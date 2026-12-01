/**
 * 表情去白底(表情包清单 `removeWhiteBackground` 的解码期实现)。
 *
 * 只处理"不透明 + 浅色近中性背景"的帧,其余原样返回。
 *
 * 像素分三类:
 * - 背景样:浅、近中性。角色的白色衣物、高光与背景同色,靠位置区分,不靠颜色。
 * - 前景核心:有任一通道很暗。轮廓线,以及所有深色、饱和色。
 * - 其余"浅色材质":奶油色、皮肤、浅色阴影、残影、抗锯齿混合。
 *
 * 步骤:
 * 1. 连通填充:从画面边框出发穿过背景样像素,置透明。边框上只有两类段落当种子:
 *    顺边框通到画面角落的(背景总连着角落),和朝内仍是纯背景的。角色的白色部位被
 *    画面边缘裁掉时(帽子顶到上边缘),它在边框那一排与背景同色,但那段两头被轮廓线
 *    截断、朝内是白与奶油色的抖动——不是种子。
 *    填充与"抖动的背景色调"交替进行:GIF 只有 256 色,软阴影被抖成"背景灰"与"带一点
 *    冷色的浅色"两种像素交织。后者通道差略大,不算背景样;若照旧当作材质,阴影带深处
 *    (两腿之间、裙摆下面、尾巴围出的口袋里)会把它当种子,留下一地白点。一个冷调浅色
 *    像素,四侧里至少三侧近处是已清除的背景,且它所在的冷调浅色小簇只有几十像素,它就是
 *    背景的一种色调。角色的浅色材质是暖色(奶油色、肤色:红高于蓝),不在此列;只认已被
 *    连通填充清掉的背景像素,被轮廓线围住的白色衣物不算,衣物图案边上的淡色抗锯齿像素
 *    因此不会被牵连。
 * 2. 可达性:自清除区向内走,不穿过"阻挡层"(前景核心、紧挨核心的偏暗像素、轮廓线上
 *    1 像素的缺口),也不从两枚对角相接的阻挡层像素之间斜穿——细的对角轮廓线是一级级
 *    台阶,四邻接会漏。走不到的未清除像素被轮廓线围住,是角色的内部;每个走得到的像素
 *    记下沿路的深度和最近的清除区像素(该处的背景色)。
 * 3. 主体:
 *    - 被围住的像素一律是主体。
 *    - 敞开区域里,离背景足够远的浅色材质是主体。纯色的(15 见方内没有背景样像素)
 *      与抖动的(白与奶油色混在一起,如针织物)各有一个深度门槛——运动残影无论成块
 *      还是抖动都浅,两个门槛都在它之上。
 *    - 比该处背景只是变暗的像素(差值几乎只有亮度分量)是阴影,不当种子。带冷色的浅色
 *      像素(抖动的背景色调)上限放宽——紫色调的投影,差里色度占比略高;明显偏暖的像素
 *      上限略收——奶油色、肤色擦着上限时被当成投影,会在手上留下洞。
 *    - 从很深的材质出发、只经过离背景足够远的像素能走到的材质,与它同属一个主体
 *      (主体靠近无轮廓软边的浅层);残影块接不到这样的出发点。
 *    - 主体要有靠山:沿"主体 ∪ 前景核心"重新走一遍,连不到锚、也连不到被围住像素的
 *      主体不算主体。锚定是沿"未清除、非阴影"的像素走的,其中有些到最后并不属于主体
 *      (镶边、被清掉的阴影碎网);只靠它们连到锚上的主体没有靠山。
 *    - 主体向外生长,不穿过背景样像素、轮廓线,也不长进轮廓线外侧的混合与阴影;贴着
 *      背景的那一层里与内侧同色的像素补回主体。
 *    - 主体掩膜闭运算,填上角色身上不宽于 4 像素的小洞(连通填充顺着偏中性的通道
 *      灌进角色内部留下的)。
 *    - 未清除的背景样区域,边界几乎全是主体或轮廓线时是角色的白色部位。
 * 4. 镶边(走得到、又不是主体的像素)不属于角色:落在「背景色—轮廓色」连线上的反解
 *    alpha(抗锯齿、软阴影),其余清除。
 * 5. 背景孤岛:挨着已透明像素、边界上大半不是轮廓线的背景样区域,清除。
 *
 * 局限(都保持原样,不做猜测):没有轮廓线、颜色渐变进背景的软边只能按阈值切断,边缘
 * 会参差;被轮廓线完全围住的背景(手臂围成的洞)与白色部位无法区分,保留;很厚的残影
 * (深度超过画面短边的 12%)、贴着无轮廓浅色部位的残影当作主体保留;带色的阴影(与
 * 背景的差里色度占三成以上)当作材质;没有轮廓线、独立成块、最窄处不到画面短边两成的
 * 浅色细部与成块的残影分不开,当作残影清除(附着在主体上的细部由主体生长保住);
 * 背景不是纯色而是浅色场景时,场景里的深色线条会被当成角色保留。
 */

/** 背景样像素:最暗通道下限(更暗的像素必含可观的前景成分)。 */
const BACKGROUND_MIN_CHANNEL = 200;
/**
 * 背景样像素:通道间最大差。背景是中性浅灰/白(实测 ≤7),角色的白色衣物、皮肤带
 * 暖色偏(实测 ≥12)——这一条把"顶到画面边缘、没有轮廓线保护"的奶油色毛衣挡在
 * 清除区之外,只靠连通性是挡不住的。
 */
const BACKGROUND_MAX_SPREAD = 10;
/** 前景核心像素:最暗通道上限(轮廓线)。 */
const CORE_MAX_CHANNEL = 150;
/** 阻挡层:最暗通道的上限。紧挨前景核心、这么暗的像素是细轮廓线上的抗锯齿像素。 */
const INK_MAX_CHANNEL = 200;
/** 同一材质:相邻像素各通道的最大差(贴着背景的那一层靠它补回主体)。 */
const BODY_COLOR_TOLERANCE = 24;
/**
 * 贴着背景的那一层里,沿这一层向远离主体的方向最多再走的步数。真实边界的这一层
 * 至多两枚像素厚(对角边缘、凸角)。
 */
const RING_EXTRA_STEPS = 1;
/** 角色身上的洞:实体掩膜闭运算的半径(像素),填上不超过两倍半径的洞。 */
const HOLE_CLOSING_RADIUS_PX = 2;
/** 未清除的背景样区域:边界上至少这个比例是主体或轮廓线,才是角色的白色部位。 */
const ENCLOSED_MIN_SOLID_SHARE = 0.9;
/** 比周围背景暗过这么多的是阴影,不是白色。 */
const SHADOW_DARKENING = 12;
/** 最近轮廓色的传播半径(像素):防阴影判定只在这个范围内找参照。 */
const NEAR_CORE_REACH_PX = 32;
/** 前景色与背景色差的平方下限:低于它无法可靠分离。 */
const MIN_CONTRAST_SQUARED = 15 * 15;
/** 混合拟合容差:像素到「背景色—前景色」连线的距离上限。 */
const BLEND_FIT_TOLERANCE = 8;
/** alpha 低于它视为"已是背景"(孤岛判定用)。 */
const BACKGROUND_ALPHA = 128;
/** 孤岛边界上轮廓线像素的占比上限。 */
const ISLAND_MAX_CORE_SHARE = 0.5;
/** 边框环里背景样像素过半,才认定是浅色背景的素材。 */
const BORDER_BACKGROUND_RATIO = 0.5;
/** alpha 小于一个量化步长视为全透明。 */
const TRANSPARENT_ALPHA = 1 / 510;
/** 可达深度的"走不到"标记。 */
const UNREACHABLE = 0xffff;
/**
 * 材质纯度的观察半径(像素):这一见方内全是材质(没有背景样像素)才算纯色。取 15 见方
 * 而不是 5:运动残影块的核心 5 见方是纯的,外面裹着很宽的抖动晕;实心部位(手、腿、
 * 帽子的针织线以外的实色区域)内部 15 见方全是材质。比这更细的部位(手指)靠主体
 * 生长长出来,不靠自己的种子。
 */
const PURITY_RADIUS_PX = 7;
/** 阴影:与背景的差小于这个量,看不出变暗。 */
const SHADOW_MIN_DIFFERENCE = 6;
/**
 * 阴影:与背景的差里,色度(通道间最大差)至多占这个比例。阴影是背景变暗,差值几乎
 * 只有亮度分量;角色的浅色部位与背景的差以色度为主。
 */
const SHADOW_MAX_CHROMA_SHARE = 0.3;
/**
 * 抖动的背景色调(冷调浅色:背景加一点蓝)的最暗通道下限与通道差上限。它只比背景样
 * 像素多几个点的色度;更暗、更艳的就是材质了。
 */
const TINTED_MIN_CHANNEL = 184;
const TINTED_MAX_SPREAD = 22;
/** 浅色调:蓝最多比红低这么多(奶油色、肤色是红明显高于蓝,不在其列)。 */
const TINTED_MAX_WARMTH = 3;
/**
 * 其中明显偏蓝的(蓝至少比红高这么多)是背景加了冷色:投在背景上的阴影带紫色调,与背景
 * 的差里色度占比略高。红蓝相近而绿偏低的粉紫灰(215,202,214 一族)则是画师给白色、奶油色
 * 部位上的阴影色阶——它也和偏蓝的色调交织出现在阴影里,靠位置认出来;但不按颜色放宽。
 */
const COOL_MIN_BLUE_OVER_RED = 8;
/** 冷调浅色像素的四侧里,至少几侧近处是已清除的背景,才算背景的一种色调。 */
const DITHER_MIN_SIDES = 3;
/** 每一侧朝外看几像素(切向 3 像素);非核心像素过半已清除,这一侧才算背景。 */
const DITHER_REACH_PX = 2;
/**
 * 只标小簇:冷调浅色的 8 连通簇不超过这么多像素(随画面短边的平方缩放)。抖动碎块是
 * 一簇簇几十像素的小块;连成大片的是材质(尾巴末端的浅色、手),不碰——否则它的软
 * 边缘会从一枚像素开始连锁溶解。
 */
const DITHER_MAX_BLOB_PX = 64;
/** 冷调浅色像素按阴影判定时的色度占比上限(带紫色调的投影,差里色度占比略高)。 */
const TINTED_SHADOW_CHROMA_SHARE = 0.45;
/** 每一侧至少有这么多个非核心像素(含画面之外),它的"过半已清除"才算数。 */
const DITHER_SIDE_MIN_SAMPLES = 3;
/** 边框种子:朝内这么见方内背景样像素的占比下限。 */
const BORDER_SEED_BACKGROUND_SHARE = 0.9;

/**
 * 下面的深度门槛按画面短边等比:常量是在 402×570 的素材上量出来的,取短边 402 为
 * 基准。残影、阴影、手脚的厚度都随画面尺寸缩放,门槛也应当如此。
 */
const REFERENCE_SHORT_SIDE = 402;
/**
 * 敞开区域里,纯色材质离背景超过这个深度才是主体(即厚度超过短边的两成)。运动残影
 * 有时不是抖动而是一整块浅色(袖子的残影),实测深度不超过 40;附着在主体上的细部
 * (手指)不靠自己的种子,由主体生长保住。
 */
const PURE_SEED_DEPTH = 40;
/** 敞开区域里,抖动材质(针织物)离背景超过这个深度才是主体;残影块实测不超过 44。 */
const MIXED_SEED_DEPTH = 48;
/** 锚定传播只经过离背景超过这个深度的像素。 */
const ANCHOR_PATH_DEPTH = 16;
/** 边框种子朝内观察的边长(像素),随画面短边等比,至少 3。 */
const BORDER_SAMPLE_PX = 15;

export type WhiteBackgroundSkipReason =
	| "already-transparent"
	| "background-not-light";

export interface WhiteBackgroundRemoval {
	/** 处理后的 RGBA 像素(新缓冲;未处理时与入参相同)。 */
	data: Uint8Array;
	/** 是否实际处理。 */
	applied: boolean;
	/** 未处理的原因(applied 为 false 时)。 */
	skippedReason?: WhiteBackgroundSkipReason;
	/** 置为全透明的像素数。 */
	removed: number;
	/** 改为部分透明的像素数(去白边、软阴影)。 */
	softened: number;
}

export function removeWhiteBackground(
	rgba: Uint8Array,
	width: number,
	height: number,
): WhiteBackgroundRemoval {
	const size = width * height;
	const result: WhiteBackgroundRemoval = {
		data: rgba.slice(),
		applied: false,
		removed: 0,
		softened: 0,
	};
	if (size === 0 || rgba.length < size * 4) return result;

	// 缓冲长度已在上面校验,索引必然命中;?? 0 只为满足未校验索引的类型要求。
	const channel = (pixel: number, offset: number): number =>
		rgba[pixel * 4 + offset] ?? 0;
	const minChannel = (pixel: number): number =>
		Math.min(channel(pixel, 0), channel(pixel, 1), channel(pixel, 2));
	const maxChannel = (pixel: number): number =>
		Math.max(channel(pixel, 0), channel(pixel, 1), channel(pixel, 2));
	const luma = (pixel: number): number =>
		(channel(pixel, 0) + channel(pixel, 1) + channel(pixel, 2)) / 3;
	const sameMaterial = (from: number, to: number): boolean =>
		Math.abs(channel(from, 0) - channel(to, 0)) <= BODY_COLOR_TOLERANCE &&
		Math.abs(channel(from, 1) - channel(to, 1)) <= BODY_COLOR_TOLERANCE &&
		Math.abs(channel(from, 2) - channel(to, 2)) <= BODY_COLOR_TOLERANCE;

	for (let offset = 3; offset < size * 4; offset += 4) {
		if ((rgba[offset] ?? 0) !== 255) {
			result.skippedReason = "already-transparent";
			return result;
		}
	}

	const isPlainBackground = (pixel: number): boolean =>
		minChannel(pixel) >= BACKGROUND_MIN_CHANNEL &&
		maxChannel(pixel) - minChannel(pixel) <= BACKGROUND_MAX_SPREAD;
	// 抖动的背景色调:见 1) 里与连通填充交替进行的标记。
	const ditherTone = new Uint8Array(size);
	const isBackgroundLike = (pixel: number): boolean =>
		isPlainBackground(pixel) || ditherTone[pixel] === 1;
	const isCore = (pixel: number): boolean =>
		minChannel(pixel) <= CORE_MAX_CHANNEL;
	const scale = Math.min(width, height) / REFERENCE_SHORT_SIDE;
	const maxDitherBlob = Math.round(DITHER_MAX_BLOB_PX * scale * scale);
	const scaled = (pixels: number): number =>
		Math.max(1, Math.round(pixels * scale));
	const borderSample = Math.max(3, scaled(BORDER_SAMPLE_PX));
	const pureSeedDepth = scaled(PURE_SEED_DEPTH);
	const mixedSeedDepth = Math.max(pureSeedDepth + 1, scaled(MIXED_SEED_DEPTH));
	const anchorPathDepth = Math.min(pureSeedDepth, scaled(ANCHOR_PATH_DEPTH));

	// 边框环,顺时针一圈(首尾相接)。背景是否浅色,以及背景亮度的中位数。
	const ring: number[] = [];
	for (let x = 0; x < width; x += 1) ring.push(x);
	for (let y = 1; y < height; y += 1) ring.push(y * width + width - 1);
	for (let x = width - 2; x >= 0; x -= 1) {
		ring.push((height - 1) * width + x);
	}
	for (let y = height - 2; y >= 1; y -= 1) ring.push(y * width);
	const borderLumas: number[] = [];
	for (const pixel of ring) {
		if (isBackgroundLike(pixel)) borderLumas.push(luma(pixel));
	}
	if (borderLumas.length < ring.length * BORDER_BACKGROUND_RATIO) {
		result.skippedReason = "background-not-light";
		return result;
	}
	borderLumas.sort((left, right) => left - right);
	const borderLuma = borderLumas[Math.floor(borderLumas.length / 2)] ?? 240;

	// 邻域遍历。diagonal 为真时连对角。
	const neighbors = (
		pixel: number,
		visit: (next: number) => void,
		diagonal = false,
	): void => {
		const x = pixel % width;
		const left = x > 0;
		const right = x + 1 < width;
		const up = pixel >= width;
		const down = pixel + width < size;
		if (left) visit(pixel - 1);
		if (right) visit(pixel + 1);
		if (up) visit(pixel - width);
		if (down) visit(pixel + width);
		if (!diagonal) return;
		if (left && up) visit(pixel - width - 1);
		if (right && up) visit(pixel - width + 1);
		if (left && down) visit(pixel + width - 1);
		if (right && down) visit(pixel + width + 1);
	};

	// 每一轮 BFS 里每个像素至多入队一次,队列容量取像素数即可。
	const queue = new Int32Array(size);
	let head = 0;
	let tail = 0;

	// 1) 连通填充。
	const cleared = new Uint8Array(size);
	// 边框上的背景样段落:通到画面角落的一直当种子;两头被截断的,朝内 borderSample 见方
	// 仍至少九成是背景样才当种子。
	const reachesCorner = new Uint8Array(ring.length);
	const corners = [0, width - 1, width + height - 2, 2 * width + height - 3];
	for (let index = 0, runStart = -1; index <= ring.length; index += 1) {
		const inRun = index < ring.length && isBackgroundLike(ring[index] ?? 0);
		if (inRun && runStart === -1) runStart = index;
		if (!inRun && runStart !== -1) {
			// 环首尾相接:末段接着首段,而首段含 0 号角。
			const reaches =
				isBackgroundLike(ring[0] ?? 0) && index === ring.length
					? true
					: corners.some((corner) => corner >= runStart && corner < index);
			if (reaches) {
				for (let at = runStart; at < index; at += 1) reachesCorner[at] = 1;
			}
			runStart = -1;
		}
	}
	const pureInward = (pixel: number): boolean => {
		const x0 = pixel % width;
		const y0 = Math.floor(pixel / width);
		const dx = x0 === 0 ? 1 : x0 === width - 1 ? -1 : 0;
		const dy = y0 === 0 ? 1 : y0 === height - 1 ? -1 : 0;
		const lateral = Math.floor(borderSample / 2);
		let samples = 0;
		let backgroundSamples = 0;
		for (let ahead = 0; ahead < borderSample; ahead += 1) {
			for (let side = -lateral; side <= lateral; side += 1) {
				const x = x0 + dx * ahead + (dx === 0 ? side : 0);
				const y = y0 + dy * ahead + (dy === 0 ? side : 0);
				if (x < 0 || y < 0 || x >= width || y >= height) continue;
				samples += 1;
				if (isBackgroundLike(y * width + x)) backgroundSamples += 1;
			}
		}
		return (
			samples > 0 && backgroundSamples >= samples * BORDER_SEED_BACKGROUND_SHARE
		);
	};
	const clear = (pixel: number): void => {
		if (cleared[pixel] || !isBackgroundLike(pixel)) return;
		cleared[pixel] = 1;
		queue[tail] = pixel;
		tail += 1;
	};
	for (const [index, pixel] of ring.entries()) {
		if ((reachesCorner[index] ?? 0) === 1 || pureInward(pixel)) clear(pixel);
	}
	while (head < tail) {
		neighbors(queue[head] ?? 0, clear);
		head += 1;
	}

	// 抖动的背景色调。GIF 只有 256 色,软阴影被抖成"背景灰"与"带一点冷色的浅色"两种像素
	// 交织;后者就是背景的一种色调,判别靠交织——它的四侧里至少三侧近处是已清除的背景。
	// 逐轮标下去:新标的色调贴着清除区的并进清除区,再继续向外填充,碎块从边缘向内溶掉。
	const isTintedLight = (pixel: number): boolean => {
		if (isCore(pixel) || isPlainBackground(pixel)) return false;
		if (minChannel(pixel) < TINTED_MIN_CHANNEL) return false;
		if (maxChannel(pixel) - minChannel(pixel) > TINTED_MAX_SPREAD) return false;
		return channel(pixel, 2) >= channel(pixel, 0) - TINTED_MAX_WARMTH;
	};
	const isCoolTinted = (pixel: number): boolean =>
		channel(pixel, 2) - channel(pixel, 0) >= COOL_MIN_BLUE_OVER_RED;
	const tinted: number[] = [];
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (isTintedLight(pixel)) tinted.push(pixel);
	}
	const sideIsCleared = (
		x: number,
		y: number,
		dx: number,
		dy: number,
	): boolean => {
		// (dx, dy) 是这一侧的法向,另一轴是切向。前景核心不计入(被轮廓线挡住的一侧不算
		// 数),画面之外算背景。
		let clearedCount = 0;
		let considered = 0;
		for (let ahead = 1; ahead <= DITHER_REACH_PX; ahead += 1) {
			for (let side = -1; side <= 1; side += 1) {
				const nx = x + dx * ahead + (dx === 0 ? side : 0);
				const ny = y + dy * ahead + (dy === 0 ? side : 0);
				if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
					clearedCount += 1;
					considered += 1;
					continue;
				}
				const next = ny * width + nx;
				if (isCore(next)) continue;
				considered += 1;
				if (cleared[next]) clearedCount += 1;
			}
		}
		return (
			considered >= DITHER_SIDE_MIN_SAMPLES && clearedCount * 2 >= considered
		);
	};
	const betweenClearedBackground = (pixel: number): boolean => {
		const x = pixel % width;
		const y = Math.floor(pixel / width);
		let sides = 0;
		if (sideIsCleared(x, y, -1, 0)) sides += 1;
		if (sideIsCleared(x, y, 1, 0)) sides += 1;
		if (sideIsCleared(x, y, 0, -1)) sides += 1;
		if (sideIsCleared(x, y, 0, 1)) sides += 1;
		return sides >= DITHER_MIN_SIDES;
	};
	const inBlob = new Uint8Array(size);
	for (let pass = 0; pass < 64; pass += 1) {
		// 只标小簇:每一轮按当前未标记的冷调浅色像素重新分簇。
		inBlob.fill(0);
		let marked = 0;
		for (const pixel of tinted) {
			if (ditherTone[pixel] || inBlob[pixel]) continue;
			const blob: number[] = [pixel];
			inBlob[pixel] = 1;
			for (let index = 0; index < blob.length; index += 1) {
				const current = blob[index] ?? 0;
				const x = current % width;
				const y = Math.floor(current / width);
				for (let dy = -1; dy <= 1; dy += 1) {
					for (let dx = -1; dx <= 1; dx += 1) {
						const nx = x + dx;
						const ny = y + dy;
						if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
						const next = ny * width + nx;
						if (inBlob[next] || ditherTone[next] || !isTintedLight(next))
							continue;
						inBlob[next] = 1;
						blob.push(next);
					}
				}
			}
			if (blob.length > maxDitherBlob) continue;
			for (const next of blob) {
				if (!betweenClearedBackground(next)) continue;
				ditherTone[next] = 1;
				marked += 1;
			}
		}
		if (marked === 0) break;
		// 新标记的色调只从贴着清除区的那些并进清除区,再继续向外填充。
		for (let pixel = 0; pixel < size; pixel += 1) {
			if (!ditherTone[pixel] || cleared[pixel]) continue;
			let touches = false;
			neighbors(pixel, (next) => {
				if (cleared[next]) touches = true;
			});
			if (!touches) continue;
			cleared[pixel] = 1;
			queue[tail] = pixel;
			tail += 1;
		}
		while (head < tail) {
			neighbors(queue[head] ?? 0, clear);
			head += 1;
		}
	}

	// 到背景的棋盘距离(只算到 1:区分"贴着背景的一层";255 = 更远)。
	const distance = new Uint8Array(size).fill(255);
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (!cleared[pixel]) continue;
		distance[pixel] = 0;
		queue[tail] = pixel;
		tail += 1;
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		const next = (distance[pixel] ?? 0) + 1;
		head += 1;
		if (next > 1) continue;
		neighbors(
			pixel,
			(other) => {
				if (distance[other] !== 255) return;
				distance[other] = next;
				queue[tail] = other;
				tail += 1;
			},
			true,
		);
	}

	// 2) 可达性。
	// 阻挡层 = 墨色 + 线段延续封口。墨色:偏暗,且本身是前景核心或紧挨着前景核心的
	// 像素。它低于"前景核心"的门槛,四邻接的 BFS 会从两枚对角相接的核心像素之间漏进
	// 角色内部。封口:四条轴上一侧一枚墨色、另一侧一枚墨色的像素,是轮廓线上的 1 像素
	// 缺口。
	const ink = new Uint8Array(size);
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (!isCore(pixel) && minChannel(pixel) > INK_MAX_CHANNEL) continue;
		let touchesCore = isCore(pixel);
		const x = pixel % width;
		const y = Math.floor(pixel / width);
		for (let dy = -1; dy <= 1 && !touchesCore; dy += 1) {
			for (let dx = -1; dx <= 1; dx += 1) {
				const nx = x + dx;
				const ny = y + dy;
				if (
					(dx !== 0 || dy !== 0) &&
					nx >= 0 &&
					ny >= 0 &&
					nx < width &&
					ny < height &&
					isCore(ny * width + nx)
				) {
					touchesCore = true;
					break;
				}
			}
		}
		if (touchesCore) ink[pixel] = 1;
	}
	const barrier = ink.slice();
	const inkAt = (x: number, y: number): boolean =>
		x >= 0 && y >= 0 && x < width && y < height && ink[y * width + x] === 1;
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			if (inkAt(x, y)) continue;
			if (
				(inkAt(x - 1, y) && inkAt(x + 1, y)) ||
				(inkAt(x, y - 1) && inkAt(x, y + 1)) ||
				(inkAt(x - 1, y - 1) && inkAt(x + 1, y + 1)) ||
				(inkAt(x - 1, y + 1) && inkAt(x + 1, y - 1))
			) {
				barrier[y * width + x] = 1;
			}
		}
	}
	const barrierAt = (x: number, y: number): boolean =>
		x >= 0 && y >= 0 && x < width && y < height && barrier[y * width + x] === 1;

	const depth = new Uint16Array(size).fill(UNREACHABLE);
	const backgroundSource = new Int32Array(size).fill(-1);
	const nextDepth = (pixel: number): number =>
		Math.min((depth[pixel] ?? 0) + 1, UNREACHABLE - 1);
	head = 0;
	tail = 0;
	const tintedStarts: number[] = [];
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (!cleared[pixel]) continue;
		let touchesForeground = false;
		neighbors(pixel, (next) => {
			if (!cleared[next]) touchesForeground = true;
		});
		if (!touchesForeground) continue;
		if (ditherTone[pixel] === 1) {
			tintedStarts.push(pixel);
			continue;
		}
		depth[pixel] = 0;
		backgroundSource[pixel] = pixel;
		queue[tail] = pixel;
		tail += 1;
	}
	const reachFromQueue = (): void => {
		while (head < tail) {
			const pixel = queue[head] ?? 0;
			const deeper = nextDepth(pixel);
			const x = pixel % width;
			const y = Math.floor(pixel / width);
			head += 1;
			const reach = (next: number): void => {
				if (cleared[next] || barrier[next] || depth[next] !== UNREACHABLE) {
					return;
				}
				depth[next] = deeper;
				backgroundSource[next] = backgroundSource[pixel] ?? 0;
				queue[tail] = next;
				tail += 1;
			};
			// 横向移动被上下两枚对角相接的阻挡层像素挡住,纵向移动被左右两枚挡住。
			const blockedAcrossRows = (nx: number): boolean =>
				(barrierAt(x, y - 1) && barrierAt(nx, y - 1)) ||
				(barrierAt(x, y + 1) && barrierAt(nx, y + 1));
			const blockedAcrossColumns = (ny: number): boolean =>
				(barrierAt(x - 1, y) && barrierAt(x - 1, ny)) ||
				(barrierAt(x + 1, y) && barrierAt(x + 1, ny));
			if (x > 0 && !blockedAcrossRows(x - 1)) reach(pixel - 1);
			if (x + 1 < width && !blockedAcrossRows(x + 1)) reach(pixel + 1);
			if (y > 0 && !blockedAcrossColumns(y - 1)) reach(pixel - width);
			if (y + 1 < height && !blockedAcrossColumns(y + 1)) {
				reach(pixel + width);
			}
		}
	};
	reachFromQueue();
	// 抖动色调起点殿后:起点色是周围像素判定投影、反解镶边时认的"该处背景色",拿带颜色的
	// 色调当背景,旁边的像素会跟着翻(浅色高光被判成投影)。纯背景起点走不到的像素才认它。
	for (const pixel of tintedStarts) {
		depth[pixel] = 0;
		backgroundSource[pixel] = pixel;
		queue[tail] = pixel;
		tail += 1;
	}
	reachFromQueue();
	// 敞开:对角阻挡会把台阶凹口里、紧挨外界的那一枚像素也封住。走不到、但四邻接着清除区
	// 或走得到的像素,算敞开;之后只从"自身不是前景核心"的敞开像素出发,并且只敞开阻挡层
	// 像素与背景样小点——窄缝(夹在两枚墨色之间的通道)沿窄缝走,墨色沿墨色走(抗锯齿带
	// 的层次);前景核心只进不出,它是轮廓线本身,从它出发会爬到轮廓线内侧。
	const nearestOutside = (pixel: number): { depth: number; source: number } => {
		let bestDepth = UNREACHABLE;
		let source = -1;
		neighbors(pixel, (next) => {
			if (depth[next] === UNREACHABLE) return;
			const candidate = nextDepth(next);
			if (candidate < bestDepth) {
				bestDepth = candidate;
				source = next;
			}
		});
		return { depth: bestDepth, source };
	};
	const openFrom = (
		outside: { depth: number; source: number },
		pixel: number,
	): void => {
		if (outside.source === -1) return;
		depth[pixel] = outside.depth;
		backgroundSource[pixel] =
			backgroundSource[outside.source] ?? outside.source;
	};
	// 先把第一轮全找出来再统一应用:同一轮里先敞开的像素不能当外界,否则敞开成了洪泛。
	const firstRound: {
		pixel: number;
		outside: { depth: number; source: number };
	}[] = [];
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (cleared[pixel] || depth[pixel] !== UNREACHABLE) continue;
		const outside = nearestOutside(pixel);
		if (outside.source === -1) continue;
		firstRound.push({ pixel, outside });
	}
	for (const { pixel, outside } of firstRound) {
		openFrom(outside, pixel);
		if (!isCore(pixel)) {
			queue[tail] = pixel;
			tail += 1;
		}
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		head += 1;
		neighbors(pixel, (next) => {
			if (cleared[next] || depth[next] !== UNREACHABLE) return;
			// 阴影里的背景样小点四周是"偏暗且挨着前景核心"的阴影像素,走不到;它们紧挨
			// 外界,只可能是阴影或背景。
			const speck = isBackgroundLike(next);
			if (!speck && !barrier[next]) return;
			const outside = nearestOutside(next);
			if (outside.source === -1) return;
			openFrom(outside, next);
			if (speck || (!isCore(next) && (!ink[next] || ink[pixel] === 1))) {
				queue[tail] = next;
				tail += 1;
			}
		});
	}
	const isEnclosed = (pixel: number): boolean =>
		!cleared[pixel] && depth[pixel] === UNREACHABLE;

	// 像素是「背景色·(1−a) + 前景色·a」的混合时,返回 a;不是这条连线上的混合返回 -1。
	// 观测色到连线的垂足 = 背景 − a·(背景 − 前景)。
	const solveCoverage = (
		pixel: number,
		core: number,
		background: number,
	): number => {
		const dr = channel(background, 0) - channel(core, 0);
		const dg = channel(background, 1) - channel(core, 1);
		const db = channel(background, 2) - channel(core, 2);
		const contrast = dr * dr + dg * dg + db * db;
		if (contrast < MIN_CONTRAST_SQUARED) return -1;
		const ox = channel(background, 0) - channel(pixel, 0);
		const oy = channel(background, 1) - channel(pixel, 1);
		const oz = channel(background, 2) - channel(pixel, 2);
		const coverage = (ox * dr + oy * dg + oz * db) / contrast;
		const fx = ox - coverage * dr;
		const fy = oy - coverage * dg;
		const fz = oz - coverage * db;
		const fitsBlend =
			fx * fx + fy * fy + fz * fz <= BLEND_FIT_TOLERANCE * BLEND_FIT_TOLERANCE;
		return fitsBlend ? coverage : -1;
	};

	// 最近的轮廓色:自全部前景核心出发,沿未清除的非核心像素传播。
	const nearCoreSource = new Int32Array(size).fill(-1);
	const nearCoreDepth = new Uint8Array(size).fill(255);
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (cleared[pixel] || !isCore(pixel)) continue;
		nearCoreSource[pixel] = pixel;
		nearCoreDepth[pixel] = 0;
		queue[tail] = pixel;
		tail += 1;
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		const nearer = (nearCoreDepth[pixel] ?? 0) + 1;
		head += 1;
		if (nearer > NEAR_CORE_REACH_PX) continue;
		neighbors(pixel, (next) => {
			if (cleared[next] || isCore(next) || nearCoreDepth[next] !== 255) {
				return;
			}
			nearCoreDepth[next] = nearer;
			nearCoreSource[next] = nearCoreSource[pixel] ?? 0;
			queue[tail] = next;
			tail += 1;
		});
	}
	// 能从背景走到、又是「背景色—最近轮廓色」混合的像素,是轮廓线外侧的抗锯齿混合或
	// 投在背景上的软阴影。主体不长进去——否则紧挨着角色的阴影会变成主体。
	const isBlendOutsideOutline = (pixel: number): boolean => {
		if (depth[pixel] === UNREACHABLE) return false;
		const core = nearCoreSource[pixel] ?? -1;
		const background = backgroundSource[pixel] ?? -1;
		if (core === -1 || background === -1) return false;
		const coverage = solveCoverage(pixel, core, background);
		return coverage > TRANSPARENT_ALPHA && coverage < 0.996;
	};

	// 3) 主体。
	// 纯色材质:这一见方内没有一个背景样像素。用前缀和查询。
	const backgroundCount = new Int32Array((width + 1) * (height + 1));
	const stride = width + 1;
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			backgroundCount[(y + 1) * stride + x + 1] =
				(backgroundCount[(y + 1) * stride + x] ?? 0) +
				(backgroundCount[y * stride + x + 1] ?? 0) -
				(backgroundCount[y * stride + x] ?? 0) +
				(isBackgroundLike(y * width + x) ? 1 : 0);
		}
	}
	const isPureMaterial = (pixel: number): boolean => {
		const x = pixel % width;
		const y = Math.floor(pixel / width);
		const x0 = Math.max(0, x - PURITY_RADIUS_PX);
		const y0 = Math.max(0, y - PURITY_RADIUS_PX);
		const x1 = Math.min(width, x + PURITY_RADIUS_PX + 1);
		const y1 = Math.min(height, y + PURITY_RADIUS_PX + 1);
		return (
			(backgroundCount[y1 * stride + x1] ?? 0) -
				(backgroundCount[y0 * stride + x1] ?? 0) -
				(backgroundCount[y1 * stride + x0] ?? 0) +
				(backgroundCount[y0 * stride + x0] ?? 0) ===
			0
		);
	};
	// 紧挨着未清除的背景样像素(白色衣物、蕾丝的白):这样的冷调浅色是白色部位自己的
	// 阴影,不是投在背景上的。
	const besideWhiteMaterial = (pixel: number): boolean => {
		const x = pixel % width;
		const y = Math.floor(pixel / width);
		for (let dy = -1; dy <= 1; dy += 1) {
			for (let dx = -1; dx <= 1; dx += 1) {
				const nx = x + dx;
				const ny = y + dy;
				if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
				const next = ny * width + nx;
				if (!cleared[next] && isPlainBackground(next)) return true;
			}
		}
		return false;
	};
	// 阴影:相对该处的背景只是变暗了。
	const isShadow = (pixel: number): boolean => {
		const background = backgroundSource[pixel] ?? -1;
		if (background === -1) return false;
		const dr = channel(pixel, 0) - channel(background, 0);
		const dg = channel(pixel, 1) - channel(background, 1);
		const db = channel(pixel, 2) - channel(background, 2);
		if (dr + dg + db >= 0) return false;
		const difference = dr * dr + dg * dg + db * db;
		if (difference < SHADOW_MIN_DIFFERENCE * SHADOW_MIN_DIFFERENCE) {
			return false;
		}
		const chroma = Math.max(dr, dg, db) - Math.min(dr, dg, db);
		// 带紫色调的阴影(偏蓝的浅色调):与背景的差里色度占比略高,上限放宽——但挨着白色
		// 材质的不放宽,那是白色部位自己的阴影;把它当成投影,白色部位的边界就凑不够
		// 九成实体,整块白会被清掉(蕾丝边)。粉紫灰不放宽:它是白色、奶油色部位上的阴影
		// 色阶,放宽会把衣物的阴影抠成一排排小孔。
		const share =
			isTintedLight(pixel) &&
			isCoolTinted(pixel) &&
			!besideWhiteMaterial(pixel)
				? TINTED_SHADOW_CHROMA_SHARE
				: SHADOW_MAX_CHROMA_SHARE;
		return chroma * chroma <= share * share * difference;
	};
	const isSeedMaterial = (pixel: number): boolean =>
		!isCore(pixel) && !isBackgroundLike(pixel) && !isShadow(pixel);
	// 锚:敞开区域里离背景足够深的材质。
	const isAnchor = (pixel: number): boolean => {
		if (isEnclosed(pixel) || !isSeedMaterial(pixel)) return false;
		return (
			(depth[pixel] ?? 0) >
			(isPureMaterial(pixel) ? pureSeedDepth : mixedSeedDepth)
		);
	};
	// 锚定:从锚出发,只经过离背景足够远的未清除像素(含未清除的背景样像素——针织物
	// 的奶油色线被白色隔开)能走到的材质,与锚同属一个主体。
	const anchored = new Uint8Array(size);
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (!isAnchor(pixel)) continue;
		anchored[pixel] = 1;
		queue[tail] = pixel;
		tail += 1;
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		head += 1;
		neighbors(pixel, (next) => {
			if (cleared[next] || isCore(next) || isShadow(next) || anchored[next]) {
				return;
			}
			if (
				depth[next] === UNREACHABLE ||
				(depth[next] ?? 0) <= anchorPathDepth
			) {
				return;
			}
			anchored[next] = 1;
			queue[tail] = next;
			tail += 1;
		});
	}
	// 种子 = 被围住的像素 + 锚定的材质(背景样像素不算,它们走"被围住的白色"判定)。沿不
	// 贴着背景的像素生长,不穿过前景核心、背景样像素和轮廓线外侧的混合/阴影。
	const body = new Uint8Array(size);
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (cleared[pixel]) continue;
		const seed =
			isEnclosed(pixel) || (anchored[pixel] === 1 && !isBackgroundLike(pixel));
		if (!seed) continue;
		body[pixel] = 1;
		queue[tail] = pixel;
		tail += 1;
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		head += 1;
		neighbors(pixel, (next) => {
			if (body[next] || cleared[next] || isCore(next) || isShadow(next)) {
				return;
			}
			if (isBackgroundLike(next) || (distance[next] ?? 0) < 2) return;
			if (isBlendOutsideOutline(next)) return;
			body[next] = 1;
			queue[tail] = next;
			tail += 1;
		});
	}
	// 贴着背景的那一层里与内侧主体同色的像素补回主体——没有轮廓线的浅色部位的边缘靠
	// 这一条。这一层在对角边缘、凸角上有两枚像素厚,最多沿它再走 RING_EXTRA_STEPS 步:
	// 更远的是贴着背景延展的细长东西(拖影、发丝),不是主体的边。补回的像素只认生长
	// 结束时的主体——按光栅顺序扫一遍,朝右下延展的拖影会被整条吞进主体,朝左上的不会。
	const ringDepth = new Uint8Array(size);
	const grown = body.slice();
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (cleared[pixel] || isCore(pixel) || distance[pixel] !== 1) continue;
		neighbors(pixel, (inner) => {
			if (ringDepth[pixel] || !grown[inner] || !sameMaterial(inner, pixel)) {
				return;
			}
			ringDepth[pixel] = 1;
			body[pixel] = 1;
			queue[tail] = pixel;
			tail += 1;
		});
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		head += 1;
		if ((ringDepth[pixel] ?? 0) > RING_EXTRA_STEPS) continue;
		neighbors(pixel, (next) => {
			if (
				ringDepth[next] ||
				body[next] ||
				cleared[next] ||
				isCore(next) ||
				distance[next] !== 1 ||
				!sameMaterial(pixel, next)
			) {
				return;
			}
			ringDepth[next] = (ringDepth[pixel] ?? 0) + 1;
			body[next] = 1;
			queue[tail] = next;
			tail += 1;
		});
	}

	// 闭运算:膨胀(实体掩膜 ∪ 前景核心)再收缩同样的半径,外部边界回到原位,角色身上
	// 不宽于两倍半径的洞被填上。画面之外算作膨胀集之外:主体挨着画面边缘时,边上的
	// 背景缺口不会被填掉。
	const dilated = new Uint8Array(size);
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (!body[pixel] && !isCore(pixel)) continue;
		dilated[pixel] = 1;
		queue[tail] = pixel;
		tail += 1;
	}
	let dilationDepth = 0;
	for (let levelTail = tail; head < tail; ) {
		if (head === levelTail) {
			dilationDepth += 1;
			if (dilationDepth >= HOLE_CLOSING_RADIUS_PX) break;
			levelTail = tail;
			continue;
		}
		const pixel = queue[head] ?? 0;
		head += 1;
		neighbors(
			pixel,
			(next) => {
				if (dilated[next]) return;
				dilated[next] = 1;
				queue[tail] = next;
				tail += 1;
			},
			true,
		);
	}
	const withinDilation = (x: number, y: number): boolean => {
		for (
			let dy = -HOLE_CLOSING_RADIUS_PX;
			dy <= HOLE_CLOSING_RADIUS_PX;
			dy += 1
		) {
			for (
				let dx = -HOLE_CLOSING_RADIUS_PX;
				dx <= HOLE_CLOSING_RADIUS_PX;
				dx += 1
			) {
				const nx = x + dx;
				const ny = y + dy;
				if (nx < 0 || ny < 0 || nx >= width || ny >= height) return false;
				if (!dilated[ny * width + nx]) return false;
			}
		}
		return true;
	};
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const pixel = y * width + x;
			if (!cleared[pixel] || !withinDilation(x, y)) continue;
			cleared[pixel] = 0;
			body[pixel] = 1;
		}
	}

	// 未清除的背景样区域(白衣物、高光、衣物里的纹理)也是主体:边界几乎全是主体或
	// 轮廓线才算。边界上还有镶边像素时,再要求不比周围背景暗——比背景暗的中性色块是
	// 阴影(如两脚之间)。"周围背景"取边界上最亮的已清除像素:紧挨着的已清除像素自己
	// 可能就是被清掉的阴影。区域内部的相邻关系不算边界。
	const visitedWhite = new Uint8Array(size);
	const componentOf = new Int32Array(size);
	let componentCount = 0;
	for (let start = 0; start < size; start += 1) {
		if (visitedWhite[start] || cleared[start] || !isBackgroundLike(start)) {
			continue;
		}
		componentCount += 1;
		const component = componentCount;
		const whites: number[] = [];
		let solidNeighbors = 0;
		let openNeighbors = 0;
		let boundary = 0;
		let lumaTotal = 0;
		let referenceLuma = borderLuma;
		visitedWhite[start] = 1;
		componentOf[start] = component;
		whites.push(start);
		for (let index = 0; index < whites.length; index += 1) {
			const pixel = whites[index] ?? 0;
			lumaTotal += luma(pixel);
			neighbors(pixel, (next) => {
				if (!cleared[next] && !visitedWhite[next] && isBackgroundLike(next)) {
					visitedWhite[next] = 1;
					componentOf[next] = component;
					whites.push(next);
					return;
				}
				if (componentOf[next] === component) return;
				boundary += 1;
				if (body[next] || isCore(next)) solidNeighbors += 1;
				else {
					openNeighbors += 1;
					if (cleared[next]) {
						referenceLuma = Math.max(referenceLuma, luma(next));
					}
				}
			});
		}
		if (solidNeighbors < boundary * ENCLOSED_MIN_SOLID_SHARE) continue;
		const darkerThanBackground =
			lumaTotal / whites.length < referenceLuma - SHADOW_DARKENING;
		if (openNeighbors > 0 && darkerThanBackground) continue;
		for (const pixel of whites) body[pixel] = 1;
	}

	// 主体的靠山。锚定是沿"未清除、非阴影"的像素走的,其中有些到最后并不属于主体(镶边、
	// 被清掉的阴影碎网);只靠它们连到锚上的主体没有靠山——阴影碎网溶掉后留下的碎块就是
	// 这样来的。沿"主体 ∪ 前景核心"重新走一遍:连不到锚、也连不到被围住像素的主体不算
	// 主体,交给镶边那一步。
	const supported = new Uint8Array(size);
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (isEnclosed(pixel) || isAnchor(pixel)) {
			supported[pixel] = 1;
			queue[tail] = pixel;
			tail += 1;
		}
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		head += 1;
		neighbors(
			pixel,
			(next) => {
				if (supported[next] || (!body[next] && !isCore(next))) return;
				supported[next] = 1;
				queue[tail] = next;
				tail += 1;
			},
			true,
		);
	}
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (body[pixel] && !supported[pixel]) body[pixel] = 0;
	}

	const inFringe = (pixel: number): boolean =>
		!cleared[pixel] && !isEnclosed(pixel) && !body[pixel] && !isCore(pixel);

	// 4) 镶边。轮廓色:镶边接触到的核心像素作种子,只沿镶边里的非核心像素传播。只取
	//    前景核心(轮廓线):它与背景对比强,连线方向可靠;拿奶油色这类浅色当参考,会把
	//    落在这条短连线上的拖影反解成近乎不透明。
	const coreSource = new Int32Array(size).fill(-1);
	head = 0;
	tail = 0;
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (cleared[pixel] || !isCore(pixel)) continue;
		let touches = false;
		neighbors(pixel, (next) => {
			if (inFringe(next)) touches = true;
		});
		if (!touches) continue;
		coreSource[pixel] = pixel;
		queue[tail] = pixel;
		tail += 1;
	}
	while (head < tail) {
		const pixel = queue[head] ?? 0;
		head += 1;
		neighbors(pixel, (next) => {
			if (!inFringe(next) || isCore(next) || coreSource[next] !== -1) {
				return;
			}
			coreSource[next] = coreSource[pixel] ?? 0;
			queue[tail] = next;
			tail += 1;
		});
	}
	const data = result.data;
	const setAlpha = (pixel: number, alpha: number): void => {
		data[pixel * 4 + 3] = alpha;
		if (alpha === 0) result.removed += 1;
		else result.softened += 1;
	};
	for (let pixel = 0; pixel < size; pixel += 1) {
		if (cleared[pixel]) {
			data[pixel * 4 + 3] = 0;
			result.removed += 1;
			continue;
		}
		if (!inFringe(pixel)) continue;
		const core = coreSource[pixel] ?? -1;
		const coverage =
			isBackgroundLike(pixel) || core === -1
				? -1
				: solveCoverage(pixel, core, backgroundSource[pixel] ?? 0);
		if (coverage < TRANSPARENT_ALPHA || coverage >= 0.996) {
			setAlpha(pixel, 0);
			continue;
		}
		data[pixel * 4] = channel(core, 0);
		data[pixel * 4 + 1] = channel(core, 1);
		data[pixel * 4 + 2] = channel(core, 2);
		setAlpha(pixel, Math.round(coverage * 255));
	}

	// 5) 背景孤岛:挨着已透明像素、且边界上大半不是轮廓线的背景样区域,是被围住的阴影,
	//    清除。眼白、衣物上的图案挨着轮廓线,不动。
	const alphaOf = (pixel: number): number => data[pixel * 4 + 3] ?? 0;
	const visited = new Uint8Array(size);
	for (let start = 0; start < size; start += 1) {
		if (visited[start] || cleared[start] || !isBackgroundLike(start)) continue;
		if (alphaOf(start) === 0 || body[start]) continue;
		const island: number[] = [];
		let backgroundNeighbors = 0;
		let coreNeighbors = 0;
		let neighborsTotal = 0;
		visited[start] = 1;
		island.push(start);
		for (let index = 0; index < island.length; index += 1) {
			const pixel = island[index] ?? 0;
			neighbors(pixel, (next) => {
				// 被围住的白色属于主体,不是孤岛的成员,只算作边界。
				const isIslandPixel =
					isBackgroundLike(next) && alphaOf(next) !== 0 && !body[next];
				if (isIslandPixel) {
					if (!visited[next]) {
						visited[next] = 1;
						island.push(next);
					}
					return;
				}
				neighborsTotal += 1;
				if (alphaOf(next) < BACKGROUND_ALPHA) backgroundNeighbors += 1;
				else if (isCore(next)) coreNeighbors += 1;
			});
		}
		if (
			backgroundNeighbors === 0 ||
			coreNeighbors > neighborsTotal * ISLAND_MAX_CORE_SHARE
		) {
			continue;
		}
		for (const pixel of island) setAlpha(pixel, 0);
	}

	result.applied = true;
	return result;
}
