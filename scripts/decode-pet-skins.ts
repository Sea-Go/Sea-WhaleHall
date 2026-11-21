import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * 皮肤帧生成器：皮肤库以 GIF 为源（skins/pet/<id>/<clip>.gif），本脚本用
 * ffmpeg 解帧直写 dist/views/pet/<id>/<clip>/f_NN.png，并按各皮肤模型声明
 * 的 CLIP_FRAME_COUNTS 精确校验帧数——帧数不符直接构建失败（防止缺失编号
 * 渲染成空帧闪烁的那类问题回流）。
 *
 * 生成产物不进 git（dist/ 已整体忽略）；CI 无 ffmpeg 时跳过并告警（皮肤
 * 空白但不作为构建失败；打包发布前需在有 ffmpeg 的环境执行）。
 */

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const skinRoot = resolve(projectRoot, "src/views/pet/skins/pet");
const outputRoot = resolve(projectRoot, "dist/views/pet");

type SkinFrameCounts = Record<string, number>;

function whichFfmpeg(): boolean {
	const probe = spawnSync("ffmpeg", ["-version"]);
	return probe.error === undefined && probe.status === 0;
}

async function loadFrameCounts(
	skinId: string,
): Promise<SkinFrameCounts | null> {
	const modulePath = resolve(skinRoot, skinId, "index.ts");
	if (!existsSync(modulePath)) return null;
	const module = (await import(
		pathToFileURL(modulePath).href
	)) as Partial<SkinFrameCountsHolder>;
	const counts = module.CLIP_FRAME_COUNTS;
	return counts && typeof counts === "object"
		? (counts as SkinFrameCounts)
		: null;
}

interface SkinFrameCountsHolder {
	CLIP_FRAME_COUNTS?: Record<string, number>;
}

export async function decodePetSkins(): Promise<void> {
	if (!whichFfmpeg()) {
		console.warn(
			"[pet-skins] ffmpeg 不可用，跳过皮肤帧生成（序列帧皮肤在本次构建产物中将为空白）。本地开发请安装 ffmpeg。",
		);
		return;
	}
	const skinIds = readdirSync(skinRoot).filter(
		(name) =>
			statSync(resolve(skinRoot, name)).isDirectory(),
	);
	for (const skinId of skinIds) {
		const skinDirectory = resolve(skinRoot, skinId);
		const gifClips = readdirSync(skinDirectory).filter(
			(name) => name.endsWith(".gif"),
		);
		if (gifClips.length === 0) continue;
		const counts = await loadFrameCounts(skinId);
		if (counts === null) {
			throw new Error(
				`皮肤 ${skinId} 有 GIF 源但 index.ts 未导出 CLIP_FRAME_COUNTS（帧数表是解帧校验的依据）。`,
			);
		}
		for (const gifName of gifClips) {
			const clip = gifName.replace(/\.gif$/, "");
			const expected = counts[clip];
			if (expected === undefined) {
				throw new Error(
					`皮肤 ${skinId} 的 CLIP_FRAME_COUNTS 缺少片段 ${clip}（GIF 源与帧数表必须一一对应）。`,
				);
			}
			const outputDirectory = resolve(outputRoot, skinId, clip);
			rmSync(outputDirectory, { recursive: true, force: true });
			mkdirSync(outputDirectory, { recursive: true });
			const extraction = spawnSync("ffmpeg", [
				"-hide_banner",
				"-loglevel",
				"error",
				"-y",
				"-i",
				resolve(skinDirectory, gifName),
				resolve(outputDirectory, "f_%02d.png"),
			]);
			if (extraction.error !== undefined || extraction.status !== 0) {
				throw new Error(`ffmpeg 解帧 ${skinId}/${gifName} 失败。`);
			}
			const extracted = readdirSync(outputDirectory).filter((name) =>
				name.endsWith(".png"),
			);
			if (extracted.length !== expected) {
				throw new Error(
					`${skinId}/${gifName} 解帧得到 ${extracted.length} 帧，与声明的 ${expected} 不符——帧数表与素材必须严格一致。`,
				);
			}
			console.log(`[pet-skins] ${skinId}/${clip}: ${expected} 帧 ✓`);
		}
	}
}

if (import.meta.main) {
	await decodePetSkins();
}
