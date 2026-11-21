import type {
	PetAnchorId,
	PetFrame,
	PetHitZone,
	PetModel,
	PetModelTheme,
	PetVector2,
} from '../../../core/types';
import {
	clamp01,
	inEllipse,
	inverseTransformPoint,
	transformPoint,
	type LocalPoseTransform,
} from '../../../models/shared';

/**
 * DeepSeek 娘（鲸鱼娘）序列帧皮肤：动画片段来自社区桌宠项目
 * dsh-whale-pet（aceice01，非商业许可），六段 192×208 序列帧——
 * idle 待机 / running 奔跑 / jumping 跳跃 / waving 挥手 / waiting 等待 /
 * failed 宕机。语义帧到片段的映射为「动作覆盖 → 色调回退 → 默认待机」。
 *
 * 版权提示：角色动画素材版权归原作者所有，非商业许可；个人/内部使用，
 * 商用需联系原作者授权。
 */

// 帧资产随 pet 视图静态发布：源是皮肤库的 <clip>.gif（src/views/pet/
// skins/pet/deepseek/），build:views 经 decode-pet-skins.ts 解帧生成
// <clip>/f_NN.png（dist/views/pet/ 同款布局），相对 index.html 引用即可
// ——不经过打包器，bun 测试环境同样可用。
const FRAME_BASE = "deepseek";
const CLIP_NAMES = [
	"idle",
	"waiting",
	"running",
	"jumping",
	"waving",
	"failed",
] as const;

/** 各片段的实际帧数——帧文件名连续，缺失编号的贴纸帧会渲染成空帧闪烁。
 *  导出供 decode-pet-skins.ts 构建 校验（帧数表与 GIF 源严格一致）。 */
export const CLIP_FRAME_COUNTS: Record<string, number> = {
	idle: 40,
	waiting: 7,
	running: 7,
	jumping: 42,
	waving: 35,
	failed: 61,
};

function framesOf(clip: string): string[] {
	const count = CLIP_FRAME_COUNTS[clip] ?? 0;
	const frames: string[] = [];
	for (let index = 1; index <= count; index += 1) {
		frames.push(
			`${FRAME_BASE}/${clip}/f_${String(index).padStart(2, "0")}.png`,
		);
	}
	return frames;
}

function buildClip(clip: string, fps: number, once: boolean) {
	return { frames: framesOf(clip), fps, once };
}

const IDLE_CLIP = buildClip('idle', 21, false);
/** 片段清单（帧文件 + fps + 是否单次播放），导出供构建脚本校验/解帧。 */
export const CLIPS: Record<string, { frames: string[]; fps: number; once: boolean }> = {
	idle: IDLE_CLIP,
	waiting: buildClip('waiting', 12, false),
	running: buildClip('running', 12, false),
	jumping: buildClip('jumping', 24, true),
	waving: buildClip('waving', 18, false),
	failed: buildClip('failed', 16, false),
};

const imageCache = new Map<string, HTMLImageElement>();

function imageFor(url: string): HTMLImageElement | null {
	const cached = imageCache.get(url);
	return cached !== undefined && cached.complete && cached.naturalWidth > 0
		? cached
		: null;
}

/** 动作 → 片段名（强反应优先；命中不到的动作用色调回退）。 */
const CLIP_BY_ACTION: Record<string, string> = {
	sleepIn: 'waiting',
	sleepLoop: 'waiting',
	wake: 'idle',
	yawn: 'waiting',
	walkLeft: 'running',
	walkRight: 'running',
	runLeft: 'running',
	runRight: 'running',
	jump: 'jumping',
	takeOff: 'jumping',
	land: 'idle',
	fallDown: 'failed',
	recoverFromFall: 'idle',
	dragStruggle: 'running',
	petHead: 'waving',
	pet: 'waving',
	clickFeedback: 'waving',
	doubleClick: 'jumping',
	rapidClickAnnoyed: 'failed',
};

/** 色调 → 片段名（与 PetTone 枚举一一对应）。 */
const CLIP_BY_TONE: Record<string, string> = {
	neutral: 'idle',
	happy: 'waving',
	busy: 'waiting',
	focused: 'waiting',
	error: 'failed',
	sick: 'failed',
	angry: 'failed',
	sleepy: 'waiting',
	love: 'waving',
	shy: 'idle',
	proud: 'waving',
	confused: 'idle',
	afraid: 'running',
	celebration: 'jumping',
};

const FALLBACK_CLIP = 'idle';

function clipFor(frame: PetFrame): {
	frames: string[];
	fps: number;
	once: boolean;
} {
	const byAction = CLIP_BY_ACTION[frame.action.id];
	if (byAction !== undefined) {
		return CLIPS[byAction] ?? IDLE_CLIP;
	}
	const byTone = CLIP_BY_TONE[frame.tone];
	return CLIPS[byTone ?? FALLBACK_CLIP] ?? IDLE_CLIP;
}

/** DeepSeek 娘主题：序列帧皮肤不使用矢量色板。 */
const DEEPSEEK_THEME: PetModelTheme = {
	colors: {},
};

const SPRITE_DRAW_HEIGHT = 118;
/** 锚点放在小腿（帧高 72% 处）：脚可下探至面板上沿，头顶不触窗。 */
const FRAME_TOP = -(SPRITE_DRAW_HEIGHT * 0.72);
const FRAME_BOTTOM = SPRITE_DRAW_HEIGHT * 0.28;

function deepseekPose(frame: PetFrame): LocalPoseTransform {
	return {
		x: 0,
		y: frame.pose.crouch * 6 + clamp01(frame.pose.lie) * 14,
		rotation: frame.pose.lean * 0.03,
		scaleX: 1,
		scaleY: 1 + frame.pose.breath * 0.012,
	};
}

function drawSprite(
	context: CanvasRenderingContext2D,
	frame: PetFrame,
): void {
	const clip = clipFor(frame);
	if (clip.frames.length === 0) return;
	const elapsed = frame.action.elapsedSeconds;
	const index = clip.once
		? Math.min(Math.floor(elapsed * clip.fps), clip.frames.length - 1)
		: Math.floor(elapsed * clip.fps) % clip.frames.length;
	const image = imageFor(clip.frames[index] ?? "");
	if (image === null) return;
	const drawWidth = SPRITE_DRAW_HEIGHT * (192 / 208);
	context.drawImage(
		image,
		-drawWidth / 2,
		FRAME_TOP,
		drawWidth,
		SPRITE_DRAW_HEIGHT,
	);
}

const DEEPSEEK_ANCHORS: Record<PetAnchorId, PetVector2> = {
	headTop: { x: 0, y: -74 },
	face: { x: 0, y: -52 },
	mouth: { x: 0, y: -34 },
	bodyCenter: { x: 0, y: -20 },
	primaryGrip: { x: 34, y: 10 },
	secondaryGrip: { x: -34, y: 10 },
	back: { x: 48, y: -30 },
	ground: { x: 0, y: 0 },
	message: { x: 0, y: 22 },
};

export const DEEPSEEK_MODEL: PetModel = {
	id: 'deepseek',
	label: 'DeepSeek 娘',
	skeleton: {
		// visualBounds 必须与 drawSprite/hitTest 的真实精灵矩形一致：
		// dev 活动区调试框（spriteScreenRect 紧贴 AABB）由它推导，
		// 命中检测包络与视线追踪同样消费此矩形。旧值(-182..+8)是占位错值。
		visualBounds: {
			x: -(SPRITE_DRAW_HEIGHT * (192 / 208)) / 2,
			y: FRAME_TOP,
			width: SPRITE_DRAW_HEIGHT * (192 / 208),
			height: SPRITE_DRAW_HEIGHT,
		},
		groundAnchor: DEEPSEEK_ANCHORS.ground,
		anchors: Object.keys(DEEPSEEK_ANCHORS) as PetAnchorId[],
		hitZones: ['head', 'face', 'body'],
	},
	theme: DEEPSEEK_THEME,
	selfContainedOverlays: true,
	async preload(): Promise<void> {
		const urls = Array.from(
			new Set(Object.values(CLIPS).flatMap((clip) => clip.frames)),
		);
		await Promise.all(
			urls.map(
				(url) =>
					new Promise<void>((resolve) => {
						const existing = imageCache.get(url);
						if (existing !== undefined) {
							resolve();
							return;
						}
						const image = new Image();
						image.onload = () => {
							imageCache.set(url, image);
							resolve();
						};
						image.onerror = () => {
							imageCache.set(url, image);
							resolve();
						};
						image.src = url;
					}),
			),
		);
	},
	draw: drawSprite,
	hitTest(localPoint, frame, padding = 0): PetHitZone | null {
		const point = inverseTransformPoint(localPoint, deepseekPose(frame));
		const safePadding = Math.max(0, padding);
		const halfWidth = (SPRITE_DRAW_HEIGHT * (192 / 208)) / 2;
		const top = FRAME_TOP;
		const bottom = FRAME_BOTTOM;
		if (
			point.x < -halfWidth - safePadding ||
			point.x > halfWidth + safePadding ||
			point.y < top - safePadding ||
			point.y > bottom + safePadding
		) {
			return null;
		}
		if (point.y < top + 40 && Math.abs(point.x) < halfWidth * 0.72) {
			return 'head';
		}
		if (inEllipse(point, 0, top + 52, 24, 18, safePadding)) {
			return 'face';
		}
		return 'body';
	},
	resolveAnchor(anchor, frame): PetVector2 {
		return transformPoint(
			{ ...DEEPSEEK_ANCHORS[anchor] },
			deepseekPose(frame),
		);
	},
};
