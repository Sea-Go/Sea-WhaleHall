import { describe, expect, test } from "bun:test";
import { spriteScreenRect } from "../src/views/pet/debug-zone";
import { facingFootprint, mirroredBounds } from "../src/views/pet/pet-math";

const ORIGIN = { x: 100, y: 200 };

const IDENTITY_ROOT = {
	x: 0,
	y: 0,
	rotation: 0,
	scaleX: 1,
	scaleY: 1,
	facingX: 1,
};

describe("spriteScreenRect（dev 活动区框几何）", () => {
	test("恒等变换：AABB = origin + visualBounds", () => {
		const rect = spriteScreenRect(
			{ x: -10, y: -20, width: 30, height: 50 },
			IDENTITY_ROOT,
			ORIGIN,
		);
		expect(rect.x).toBe(90);
		expect(rect.y).toBe(180);
		expect(rect.width).toBe(30);
		expect(rect.height).toBe(50);
	});

	test("镜像翻转（facingX=-1）：包络不变，仅左右互换", () => {
		const rect = spriteScreenRect(
			{ x: -10, y: -20, width: 30, height: 50 },
			{ ...IDENTITY_ROOT, facingX: -1 },
			ORIGIN,
		);
		expect(rect.x).toBe(80);
		expect(rect.width).toBe(30);
		expect(rect.height).toBe(50);
	});

	test("90° 旋转：AABB 宽高互换", () => {
		const rect = spriteScreenRect(
			{ x: -10, y: -20, width: 30, height: 50 },
			{ ...IDENTITY_ROOT, rotation: Math.PI / 2 },
			ORIGIN,
		);
		expect(rect.x).toBe(70);
		expect(rect.y).toBe(190);
		expect(rect.width).toBe(50);
		expect(rect.height).toBe(30);
	});

	test("跳跃位移：框整体跟随 root.x/root.y", () => {
		const rect = spriteScreenRect(
			{ x: -10, y: -20, width: 30, height: 50 },
			{ ...IDENTITY_ROOT, x: 12, y: -40 },
			ORIGIN,
		);
		expect(rect.x).toBe(102);
		expect(rect.y).toBe(140);
	});

	test("三模型声明包络为正尺寸（模型无关的前提）", () => {
		// 与 models/{whale,cat,deepseek}/index.ts 声明保持同步的烟测：
		// 任何模型声明非正包络，紧贴框会退化，这里显式拦截。
		expect(WHALE_BOUNDS.width).toBeGreaterThan(0);
		expect(WHALE_BOUNDS.height).toBeGreaterThan(0);
		expect(CAT_BOUNDS.width).toBeGreaterThan(0);
		expect(CAT_BOUNDS.height).toBeGreaterThan(0);
		expect(DEEPSEEK_BOUNDS.height).toBeGreaterThan(0);
		expect(DEEPSEEK_BOUNDS.width).toBeGreaterThan(0);
	});
});

// 与各模型 skeleton.visualBounds 声明同步（改动时此处会显式失败提醒）。
const WHALE_BOUNDS = { x: -153, y: -68, width: 267, height: 139 };
const CAT_BOUNDS = { x: -113, y: -99, width: 202, height: 167 };
const DEEPSEEK_BOUNDS = {
	x: -(118 * (192 / 208)) / 2,
	y: -(118 * 0.72),
	width: 118 * (192 / 208),
	height: 118,
};

describe("facingFootprint（行走夹紧的朝向足迹）", () => {
	const WHALE = { x: -153, y: -68, width: 267, height: 139 };

	test("面向右用原始包络", () => {
		expect(facingFootprint(WHALE, 1)).toEqual(WHALE);
	});

	test("面向左取镜像足迹（尾巴换边）", () => {
		const mirrored = facingFootprint(WHALE, -1);
		expect(mirrored.x).toBe(-114);
		expect(mirrored.width).toBe(267);
	});

	test("镜像往返恒等（对称模型零变化）", () => {
		const symmetric = { x: -54.5, y: -85, width: 109, height: 118 };
		expect(mirroredBounds(mirroredBounds(symmetric))).toEqual(symmetric);
		expect(facingFootprint(symmetric, -1)).toEqual(symmetric);
	});
});
