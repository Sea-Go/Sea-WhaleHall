import { describe, expect, test } from "bun:test";
import {
	removeWhiteBackground,
	type WhiteBackgroundRemoval,
} from "../scripts/sticker-background";

type Rgb = readonly [number, number, number];

// 合成夹具(与任何现役表情无关):浅灰背景 + 若干矩形色块。
const BACKGROUND: Rgb = [240, 240, 240];
const OUTLINE: Rgb = [30, 30, 30];
const NAVY: Rgb = [40, 50, 110];
const CREAM: Rgb = [246, 233, 229];
const ENCLOSED_WHITE: Rgb = [250, 250, 250];
const SHADING: Rgb = [215, 215, 220];
const SOFT_SHADOW: Rgb = [210, 212, 221];
const MOTION_TRAIL: Rgb = [243, 229, 235];

function fixture(width: number, height: number) {
	const data = new Uint8Array(width * height * 4).fill(255);
	for (let offset = 0; offset < data.length; offset += 4) {
		data.set(BACKGROUND, offset);
	}
	return {
		data,
		/** 闭区间矩形填色。 */
		fill(x0: number, y0: number, x1: number, y1: number, color: Rgb): void {
			for (let y = y0; y <= y1; y += 1) {
				for (let x = x0; x <= x1; x += 1) {
					data.set(color, (y * width + x) * 4);
				}
			}
		},
		offset(x: number, y: number): number {
			return (y * width + x) * 4;
		},
	};
}

const alphaOf = (result: WhiteBackgroundRemoval, offset: number): number =>
	result.data[offset + 3] ?? 0;
const colorOf = (result: WhiteBackgroundRemoval, offset: number): number[] => [
	result.data[offset] ?? 0,
	result.data[offset + 1] ?? 0,
	result.data[offset + 2] ?? 0,
];

/** 断言一个闭区间矩形内每个像素的 alpha 都落在 [low, high]。 */
function expectAlphaBetween(
	result: WhiteBackgroundRemoval,
	width: number,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	low: number,
	high: number,
): void {
	for (let y = y0; y <= y1; y += 1) {
		for (let x = x0; x <= x1; x += 1) {
			const alpha = alphaOf(result, (y * width + x) * 4);
			expect(alpha).toBeGreaterThanOrEqual(low);
			expect(alpha).toBeLessThanOrEqual(high);
		}
	}
}

describe("removeWhiteBackground", () => {
	test("清除与边缘连通的背景;轮廓线围住的白色不动", () => {
		const size = 16;
		const image = fixture(size, size);
		image.fill(5, 5, 10, 10, OUTLINE);
		image.fill(6, 6, 9, 9, ENCLOSED_WHITE);
		const result = removeWhiteBackground(image.data, size, size);
		expect(result.applied).toBe(true);
		expect(result.softened).toBe(0);
		expect(result.removed).toBe(220);
		for (let y = 0; y < size; y += 1) {
			for (let x = 0; x < size; x += 1) {
				const offset = image.offset(x, y);
				const insideOutline = x >= 5 && x <= 10 && y >= 5 && y <= 10;
				const insideWhite = x >= 6 && x <= 9 && y >= 6 && y <= 9;
				if (!insideOutline) {
					expect(alphaOf(result, offset)).toBe(0);
				} else {
					expect(alphaOf(result, offset)).toBe(255);
					expect(colorOf(result, offset)).toEqual(
						insideWhite ? [...ENCLOSED_WHITE] : [...OUTLINE],
					);
				}
			}
		}
	});

	test("抗锯齿混合像素反解为部分透明,颜色换成轮廓色", () => {
		const size = 16;
		const image = fixture(size, size);
		image.fill(6, 6, 9, 9, OUTLINE);
		// 25% 轮廓色 + 75% 背景色。
		image.data.set([188, 188, 188], image.offset(5, 6));
		const result = removeWhiteBackground(image.data, size, size);
		const blend = image.offset(5, 6);
		// 52 / 210 ≈ 0.248 → 63。
		expect(alphaOf(result, blend)).toBe(63);
		expect(colorOf(result, blend)).toEqual([...OUTLINE]);
		expect(result.softened).toBe(1);
		expect(result.removed).toBe(239);
	});

	test("软阴影反解为轮廓色的低透明度", () => {
		const size = 16;
		const image = fixture(size, size);
		image.fill(6, 6, 9, 9, NAVY);
		// 15% 海军蓝 + 85% 背景色:带色偏,不是"背景样"像素。
		image.fill(4, 6, 5, 9, SOFT_SHADOW);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 4, 6, 5, 9, 30, 46);
		for (let y = 6; y <= 9; y += 1) {
			expect(colorOf(result, image.offset(4, y))).toEqual([...NAVY]);
			expect(colorOf(result, image.offset(5, y))).toEqual([...NAVY]);
		}
		expect(result.softened).toBe(8);
		expect(alphaOf(result, image.offset(6, 6))).toBe(255);
	});

	test("主体不长进紧挨着轮廓线的阴影", () => {
		const size = 20;
		const image = fixture(size, size);
		image.fill(6, 6, 13, 13, NAVY);
		// 阴影带紧贴轮廓线下方,离背景足够远(≥2px),不是背景色。
		image.fill(6, 14, 13, 17, SOFT_SHADOW);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 6, 14, 13, 17, 0, 46);
		expect(result.softened).toBe(32);
	});

	test("反解不出前景色的淡色拖影清除", () => {
		const size = 16;
		const image = fixture(size, size);
		image.data.set(MOTION_TRAIL, image.offset(2, 12));
		const result = removeWhiteBackground(image.data, size, size);
		expect(result.applied).toBe(true);
		expect(alphaOf(result, image.offset(2, 12))).toBe(0);
		expect(result.removed).toBe(256);
	});

	test("已有透明像素的帧不处理", () => {
		const size = 16;
		const image = fixture(size, size);
		image.fill(5, 5, 10, 10, OUTLINE);
		image.data[image.offset(0, 0) + 3] = 0;
		const result = removeWhiteBackground(image.data, size, size);
		expect(result.applied).toBe(false);
		expect(result.skippedReason).toBe("already-transparent");
		expect(result.data).toEqual(image.data);
	});

	test("背景不是浅色则不处理", () => {
		const size = 16;
		const image = fixture(size, size);
		image.fill(0, 0, size - 1, size - 1, [20, 20, 30]);
		image.fill(6, 6, 9, 9, ENCLOSED_WHITE);
		const result = removeWhiteBackground(image.data, size, size);
		expect(result.applied).toBe(false);
		expect(result.skippedReason).toBe("background-not-light");
		expect(result.data).toEqual(image.data);
	});

	test("没有轮廓线、有厚实内部的浅色部位保持不透明", () => {
		const size = 64;
		const image = fixture(size, size);
		image.fill(12, 12, 51, 51, CREAM);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 12, 12, 51, 51, 255, 255);
		expect(colorOf(result, image.offset(12, 12))).toEqual([...CREAM]);
		expect(colorOf(result, image.offset(32, 32))).toEqual([...CREAM]);
		// 背景全部清除:4096 − 1600。
		expect(result.removed).toBe(2496);
	});

	test("已知局限:没有轮廓线又细到没有厚实内部的浅色元素被清除", () => {
		const size = 64;
		const image = fixture(size, size);
		image.fill(2, 2, 4, 4, CREAM);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 2, 2, 4, 4, 0, 0);
	});

	test("被主体围住、比背景暗的中性色块是阴影,清除(两脚之间的阴影)", () => {
		const width = 52;
		const height = 48;
		const image = fixture(width, height);
		// 两条厚实的腿,顶上相连;腿之间上方是背景色的暗块,下方是通向背景的
		// 软阴影;腿的内缘有轮廓线。
		image.fill(4, 4, 21, 43, CREAM);
		image.fill(30, 4, 47, 43, CREAM);
		image.fill(22, 4, 29, 5, CREAM);
		image.fill(22, 6, 29, 29, SHADING);
		image.fill(22, 30, 29, 39, SOFT_SHADOW);
		image.fill(21, 30, 21, 39, NAVY);
		image.fill(30, 30, 30, 39, NAVY);
		const result = removeWhiteBackground(image.data, width, height);
		expectAlphaBetween(result, width, 22, 6, 29, 29, 0, 0);
		expectAlphaBetween(result, width, 22, 30, 29, 39, 30, 46);
		const columns: [number, number][] = [
			[4, 21],
			[30, 47],
		];
		for (const [x0, x1] of columns) {
			for (let y = 4; y <= 29; y += 1) {
				for (let x = x0; x <= x1; x += 1) {
					expect(alphaOf(result, image.offset(x, y))).toBe(255);
				}
			}
		}
		expectAlphaBetween(result, width, 22, 4, 29, 5, 255, 255);
	});

	test("被实体围住的小洞补回(软边渐变把连通填充引进了角色内部)", () => {
		const size = 64;
		const image = fixture(size, size);
		image.fill(12, 12, 51, 51, CREAM);
		// 衣物内部一个 3×3 的背景色小洞。
		image.fill(30, 30, 32, 32, BACKGROUND);
		const result = removeWhiteBackground(image.data, size, size);
		// 4096 − 1600 个背景像素被清除;衣物内部的洞不算背景。
		expect(result.removed).toBe(2496);
		expectAlphaBetween(result, size, 30, 30, 32, 32, 255, 255);
	});

	test("没有轮廓线的斜边不缺像素", () => {
		const size = 56;
		const image = fixture(size, size);
		// 一个方块切掉左上角:一条斜边、两条直边、四个凸角。
		const cream = (x: number, y: number): boolean =>
			x - 8 + y - 8 >= 20 && x <= 47 && y <= 47;
		for (let y = 0; y < size; y += 1) {
			for (let x = 0; x < size; x += 1) {
				if (cream(x, y)) image.data.set(CREAM, image.offset(x, y));
			}
		}
		const result = removeWhiteBackground(image.data, size, size);
		for (let y = 0; y < size; y += 1) {
			for (let x = 0; x < size; x += 1) {
				expect(alphaOf(result, image.offset(x, y))).toBe(cream(x, y) ? 255 : 0);
			}
		}
	});

	test("贴着主体延展的拖影只被带进一枚像素,与延展方向无关", () => {
		const width = 64;
		const height = 96;
		const image = fixture(width, height);
		// 左块向右拖出一条 24 像素的残影,右块向左拖出一条一样的。
		image.fill(2, 4, 21, 47, CREAM);
		image.fill(22, 16, 45, 16, CREAM);
		image.fill(42, 52, 61, 95, CREAM);
		image.fill(18, 64, 41, 64, CREAM);
		const result = removeWhiteBackground(image.data, width, height);
		expectAlphaBetween(result, width, 2, 4, 21, 47, 255, 255);
		expectAlphaBetween(result, width, 42, 52, 61, 95, 255, 255);
		let rightKept = 0;
		let leftKept = 0;
		for (let x = 22; x <= 45; x += 1) {
			rightKept += alphaOf(result, image.offset(x, 16)) > 0 ? 1 : 0;
			leftKept += alphaOf(result, image.offset(63 - x, 64)) > 0 ? 1 : 0;
		}
		expect(rightKept).toBeLessThanOrEqual(2);
		expect(leftKept).toBe(rightKept);
		expect(alphaOf(result, image.offset(45, 16))).toBe(0);
		expect(alphaOf(result, image.offset(18, 64))).toBe(0);
	});

	test("被画面上边缘裁掉的白色针织物不被当成背景", () => {
		const size = 64;
		const image = fixture(size, size);
		// 针织物:白色,隔一行一条奶油色的线。左、右、下三面有轮廓线,顶到画面上边缘。
		for (let y = 0; y <= 29; y += 1) {
			for (let x = 14; x <= 49; x += 1) {
				image.data.set(
					y % 2 === 1 ? CREAM : ENCLOSED_WHITE,
					image.offset(x, y),
				);
			}
		}
		image.fill(12, 0, 13, 31, NAVY);
		image.fill(50, 0, 51, 31, NAVY);
		image.fill(12, 30, 51, 31, NAVY);
		const result = removeWhiteBackground(image.data, size, size);
		for (let y = 0; y <= 29; y += 1) {
			for (let x = 14; x <= 49; x += 1) {
				expect(alphaOf(result, image.offset(x, y))).toBe(255);
			}
		}
		expect(alphaOf(result, image.offset(30, 40))).toBe(0);
	});

	test("贴着画面下边缘、两头被轮廓线截断的背景照样清除(两腿之间)", () => {
		const size = 64;
		const image = fixture(size, size);
		image.fill(14, 20, 25, 63, NAVY);
		image.fill(38, 20, 49, 63, NAVY);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 26, 20, 37, 63, 0, 0);
		expectAlphaBetween(result, size, 14, 20, 25, 63, 255, 255);
	});

	test("被轮廓线围住的大块白色区域不因区域内部的相邻关系被当成背景", () => {
		const size = 96;
		const image = fixture(size, size);
		image.fill(8, 8, 87, 87, CREAM);
		image.fill(8, 8, 87, 9, NAVY);
		image.fill(8, 88 - 1, 87, 87, NAVY);
		image.fill(8, 8, 9, 87, NAVY);
		image.fill(86, 8, 87, 87, NAVY);
		image.fill(20, 20, 75, 75, ENCLOSED_WHITE);
		// 一条 4 像素宽的阴影通道从白色区域顶上通到外面。
		image.fill(44, 4, 47, 19, SOFT_SHADOW);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 20, 20, 75, 75, 255, 255);
		// 通道本身是阴影:清除或反解成半透明,不是不透明的主体。
		expectAlphaBetween(result, size, 44, 4, 47, 19, 0, 60);
	});

	test("两脚之间、被阴影条隔在里面的背景清除", () => {
		const size = 120;
		const image = fixture(size, size);
		image.fill(10, 10, 109, 39, NAVY);
		image.fill(20, 40, 49, 99, CREAM);
		image.fill(70, 40, 99, 99, CREAM);
		image.fill(10, 100, 109, 109, SOFT_SHADOW);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 50, 40, 69, 99, 0, 0);
		expectAlphaBetween(result, size, 20, 40, 49, 99, 255, 255);
		expectAlphaBetween(result, size, 70, 40, 99, 99, 255, 255);
	});

	test("阴影按该处的背景判断,不按边框的中位数", () => {
		const size = 402;
		const image = fixture(size, size);
		// 边框一圈偏灰(中位数 230),画面里的背景更亮(244);一块厚阴影只比它暗十来级。
		image.fill(0, 0, size - 1, size - 1, [244, 244, 246]);
		image.fill(0, 0, size - 1, 2, BACKGROUND);
		image.fill(0, size - 3, size - 1, size - 1, BACKGROUND);
		image.fill(0, 0, 2, size - 1, BACKGROUND);
		image.fill(size - 3, 0, size - 1, size - 1, BACKGROUND);
		image.fill(100, 100, 299, 299, [228, 218, 224]);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 100, 100, 299, 199, 0, 0);
	});

	test("独立成块的浅色材质:厚度不到短边两成的当作残影清除,更厚的保留", () => {
		const size = 402;
		const image = fixture(size, size);
		image.fill(20, 20, 89, 89, CREAM);
		image.fill(200, 20, 319, 139, CREAM);
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 20, 20, 89, 89, 0, 0);
		expectAlphaBetween(result, size, 200, 20, 319, 139, 255, 255);
	});

	test("抖动的浅色块(白与奶油色混合)要非常深才算主体", () => {
		const size = 402;
		const image = fixture(size, size);
		// 外面一圈奶油色,里面白与奶油色隔行相间——白色不与背景连通。
		const blobs: [number, number, number, number][] = [
			[20, 20, 107, 107],
			[200, 20, 359, 179],
		];
		for (const [x0, y0, x1, y1] of blobs) {
			image.fill(x0, y0, x1, y1, CREAM);
			for (let y = y0 + 2; y <= y1 - 2; y += 1) {
				for (let x = x0 + 2; x <= x1 - 2; x += 1) {
					image.data.set(
						y % 2 === 0 ? ENCLOSED_WHITE : CREAM,
						image.offset(x, y),
					);
				}
			}
		}
		const result = removeWhiteBackground(image.data, size, size);
		expectAlphaBetween(result, size, 20, 20, 107, 107, 0, 0);
		expectAlphaBetween(result, size, 200, 20, 359, 179, 255, 255);
	});
});
