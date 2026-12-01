/**
 * 表情包导入工具(《桌宠包标准 v1》§8):
 * 任何 QQ 表情包 GIF 文件夹一条命令成包。
 *
 * 用法:bun run scripts/import-sticker-pack.ts <gif目录> <packId> [label] [--remove-white-background]
 * 产出:stickers/<packId>/{stickers.json,*.gif}
 *
 * --remove-white-background:素材是不透明浅色背景时加上,解码成帧时去底
 * (scripts/sticker-background.ts)。透明底的素材不需要。
 *
 * 重新导入同一个包时,沿用已有清单里人工填写的内容:license、version、
 * 没传 label 时的 label、各表情的 tags。去白底以本次是否带选项为准。
 */

import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE =
	"用法:bun run scripts/import-sticker-pack.ts <gif目录> <packId> [label] [--remove-white-background]";
const REMOVE_WHITE_BACKGROUND = "--remove-white-background";
const PLACEHOLDER_LICENSE = "待补:QQ 表情包多为网络二创,标注出处与非商用";

interface StickerManifestEntry {
	id: string;
	file: string;
	durationMs: number;
	tags?: readonly string[];
	removeWhiteBackground?: true;
}

interface StickerManifest {
	schema: "whalehall.sticker-pack.v1";
	id: string;
	label: string;
	version: string;
	cover: string;
	license: string;
	stickers: StickerManifestEntry[];
}

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const stickersRoot = join(projectRoot, "stickers");

const args = process.argv.slice(2);
const unknownOptions = args.filter(
	(arg) => arg.startsWith("--") && arg !== REMOVE_WHITE_BACKGROUND,
);
if (unknownOptions.length > 0) {
	console.error(`未知选项:${unknownOptions.join(" ")}\n${USAGE}`);
	process.exit(1);
}
const removeWhiteBackground = args.includes(REMOVE_WHITE_BACKGROUND);
const [sourceDir, packId, labelArg] = args.filter(
	(arg) => !arg.startsWith("--"),
);
if (!sourceDir || !packId) {
	console.error(USAGE);
	process.exit(1);
}
if (!/^[a-z][a-z0-9-]{1,31}$/.test(packId)) {
	console.error("packId 须符合 ^[a-z][a-z0-9-]{1,31}$");
	process.exit(1);
}

const gifs = readdirSync(sourceDir).filter((name) => name.endsWith(".gif"));
if (gifs.length === 0) {
	console.error("目录中没有 GIF 文件。");
	process.exit(1);
}

function probeDurationMs(path: string): number {
	const probe = spawnSync(
		"ffprobe",
		["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
		{ encoding: "utf8" },
	);
	const seconds = Number.parseFloat((probe.stdout ?? "").trim());
	return Number.isFinite(seconds) ? Math.round(seconds * 1000) : 2000;
}

const packDir = join(stickersRoot, packId);
const manifestPath = join(packDir, "stickers.json");

function readExistingManifest(): Partial<StickerManifest> | undefined {
	try {
		const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
		if (typeof raw !== "object" || raw === null) return undefined;
		const record = raw as Partial<StickerManifest>;
		return record.id === packId ? record : undefined;
	} catch {
		return undefined;
	}
}

const existing = readExistingManifest();
const existingByFile = new Map(
	(existing?.stickers ?? []).map((entry) => [entry.file, entry]),
);

mkdirSync(packDir, { recursive: true });

const entries = gifs.map((file) => {
	copyFileSync(join(sourceDir, file), join(packDir, file));
	const id = file.replace(/\.gif$/, "");
	const tags = existingByFile.get(file)?.tags;
	return {
		id,
		file,
		durationMs: probeDurationMs(join(packDir, file)),
		...(removeWhiteBackground ? { removeWhiteBackground: true as const } : {}),
		...(tags ? { tags } : {}),
	};
});

const totalBytes = entries.reduce(
	(sum, entry) => sum + statSync(join(packDir, entry.file)).size,
	0,
);

const isText = (value: unknown): value is string =>
	typeof value === "string" && value.length > 0;
const existingLicense = existing?.license;
const license =
	isText(existingLicense) && existingLicense !== PLACEHOLDER_LICENSE
		? existingLicense
		: PLACEHOLDER_LICENSE;
const cover = entries.some((entry) => entry.file === existing?.cover)
	? (existing?.cover ?? "")
	: (entries[0]?.file ?? "");

const manifest: StickerManifest = {
	schema: "whalehall.sticker-pack.v1",
	id: packId,
	label: labelArg ?? (isText(existing?.label) ? existing.label : packId),
	version: isText(existing?.version) ? existing.version : "1.0.0",
	cover,
	license,
	stickers: entries,
};

writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
	`stickers/${packId}: ${entries.length} 条 / ${(totalBytes / 1024 / 1024).toFixed(1)}MB` +
		(removeWhiteBackground ? ",已标记去白底(解码成帧时生效)" : "") +
		`.`,
);
if (license === PLACEHOLDER_LICENSE) {
	console.log("请补 stickers.json 的 license 出处。");
}
