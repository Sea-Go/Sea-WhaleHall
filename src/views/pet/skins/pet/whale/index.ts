import type {
	PetAnchorId,
	PetFrame,
	PetHitZone,
	PetModel,
	PetModelTheme,
	PetVector2,
} from '../../../core/types';
import { inEllipse } from '../../../models/shared';
import { BAKED_FPS, CLIP_PLANS } from '../clip-plans';

/**
 * 泡泡鲸序列帧皮肤：动作素材为 <clip>.gif（每片段对应一个真实目录动作，
 * 由 scripts/render-pet-skins.ts 从矢量绘制源离线烘焙——改形象/动作先改
 * 绘制源 scripts/pet-vector-sources.ts，再 bun run render:pet-skins 重烘焙）。
 * 片段名 = 真实动作名（镜像对合并为 walk/run/turn）；共享引擎特效照常叠加。
 */

// 帧资产随 pet 视图静态发布：源是皮肤库的 <clip>.gif（src/views/pet/
// skins/pet/whale/），build:views / pre-build 经 decode-pet-skins.ts 解帧
// 直写 dist/views/pet/whale/，相对 index.html 引用即可。
const FRAME_BASE = 'whale';

// 精灵矩形与 GIF 画布同尺寸；visualBounds 必须与 drawSprite 的真实精灵
// 矩形一致：dev 活动区调试框（spriteScreenRect 立足线由它推导），行走
// 夹紧与命中检测同样消费此矩形。
const SPRITE_LEFT = -153;
const SPRITE_TOP = -68;
const SPRITE_WIDTH = 267;
const SPRITE_HEIGHT = 139;

/** 片段帧数表：由烘焙计划（clip-plans.ts，全目录派生）同源派生，导出供
 * decode-pet-skins.ts 构建校验。 */
export const CLIP_FRAME_COUNTS: Record<string, number> = Object.fromEntries(
	CLIP_PLANS.whale.map((plan) => [plan.clip, plan.frames]),
);

const CLIP_LIST = CLIP_PLANS.whale.map((plan) => ({
	clip: plan.clip,
	frames: framesOf(plan.clip, plan.frames),
	fps: BAKED_FPS,
	once: plan.once,
}));

function framesOf(clip: string, count: number): string[] {
	const frames: string[] = [];
	for (let index = 1; index <= count; index += 1) {
		frames.push(`${FRAME_BASE}/${clip}/f_${String(index).padStart(2, '0')}.png`);
	}
	return frames;
}

const imageCache = new Map<string, HTMLImageElement>();
const pendingLoads = new Set<string>();

/** 懒加载：全目录 ~130 段不做全量预载，首次绘制按需拉取。 */
function ensureImage(url: string): void {
	if (imageCache.has(url) || pendingLoads.has(url)) return;
	pendingLoads.add(url);
	const image = new Image();
	image.onload = () => {
		pendingLoads.delete(url);
		imageCache.set(url, image);
	};
	image.onerror = () => {
		// 失败不缓存：帧文件补齐后下一次绘制即可恢复，不残留毒丸。
		pendingLoads.delete(url);
	};
	image.src = url;
}

/** 动作 → 片段：全目录 1:1（镜像对已合并），由烘焙计划派生。 */
const CLIP_BY_ACTION: Record<string, string> = Object.fromEntries(
	CLIP_PLANS.whale.flatMap((plan) =>
		plan.actions.map((action) => [action, plan.clip]),
	),
);

/** 情绪色调映射到最贴近的已烘焙片段（行为语义，非换色）。 */
const CLIP_BY_TONE: Record<string, string> = {
	error: 'fallDown',
	sick: 'fallDown',
	sleepy: 'sleepLoop',
	love: 'petHead',
	happy: 'petHead',
	celebration: 'jump',
	confused: 'lookAround',
};

const FALLBACK_CLIP = 'idle';

function clipFor(frame: PetFrame): {
	frames: string[];
	fps: number;
	once: boolean;
} {
	const byAction = CLIP_BY_ACTION[frame.action.id];
	if (byAction !== undefined) return lookupClip(byAction);
	const byTone = CLIP_BY_TONE[frame.tone];
	return lookupClip(byTone ?? FALLBACK_CLIP);
}

function lookupClip(name: string): {
	frames: string[];
	fps: number;
	once: boolean;
} {
	const found = CLIP_LIST.find((clip) => clip.clip === name);
	return found ?? { frames: [], fps: BAKED_FPS, once: false };
}

/** 泡泡鲸主题：序列帧皮肤不使用矢量色板。 */
const WHALE_THEME: PetModelTheme = {
	colors: {},
};

const WHALE_ANCHORS: Record<PetAnchorId, PetVector2> = {
	headTop: { x: 51, y: -60 },
	face: { x: 61, y: -14 },
	mouth: { x: 72, y: 4 },
	bodyCenter: { x: 0, y: 0 },
	primaryGrip: { x: 49, y: 48 },
	secondaryGrip: { x: -4, y: 44 },
	back: { x: 3, y: -51 },
	ground: { x: 0, y: 64 },
	message: { x: 0, y: 82 },
};

export const WHALE_MODEL: PetModel = {
	id: 'whale',
	label: '泡泡鲸',
	skeleton: {
		visualBounds: {
			x: SPRITE_LEFT,
			y: SPRITE_TOP,
			width: SPRITE_WIDTH,
			height: SPRITE_HEIGHT,
		},
		groundAnchor: WHALE_ANCHORS.ground,
		anchors: Object.keys(WHALE_ANCHORS) as PetAnchorId[],
		hitZones: ['head', 'face', 'body'],
	},
	theme: WHALE_THEME,
	draw(context, frame): void {
		const clip = clipFor(frame);
		if (clip.frames.length === 0) return;
		const elapsed = frame.action.elapsedSeconds;
		const index = clip.once
			? Math.min(Math.floor(elapsed * clip.fps), clip.frames.length - 1)
			: Math.floor(elapsed * clip.fps) % clip.frames.length;
		const url = clip.frames[index] ?? '';
		ensureImage(url);
		const image = imageCache.get(url);
		if (!image || !image.complete || image.naturalWidth === 0) return;
		context.drawImage(
			image,
			SPRITE_LEFT,
			SPRITE_TOP,
			SPRITE_WIDTH,
			SPRITE_HEIGHT,
		);
	},
	hitTest(localPoint, _frame, padding = 0): PetHitZone | null {
		const safePadding = Math.max(0, padding);
		const point = localPoint;
		const right = SPRITE_LEFT + SPRITE_WIDTH;
		const bottom = SPRITE_TOP + SPRITE_HEIGHT;
		if (
			point.x < SPRITE_LEFT - safePadding ||
			point.x > right + safePadding ||
			point.y < SPRITE_TOP - safePadding ||
			point.y > bottom + safePadding
		) {
			return null;
		}
		if (inEllipse(point, 61, -14, 32, 33, safePadding)) return 'face';
		if (point.y < SPRITE_TOP + 52 && point.x > 20 && point.x < 96) {
			return 'head';
		}
		return 'body';
	},
	resolveAnchor(anchor, _frame): PetVector2 {
		return { ...WHALE_ANCHORS[anchor] };
	},
};
