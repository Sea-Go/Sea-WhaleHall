import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({
	url: "http://whalehall-pet-dev-zone.test/",
	width: 320,
	height: 250,
});
const reactActEnvironment = globalThis as typeof globalThis & {
	IS_REACT_ACT_ENVIRONMENT?: boolean;
};
reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

const [{ act, cleanup, render }, { PetDevDebugOverlay }] = await Promise.all([
	import("@testing-library/react"),
	import("../src/views/pet/PetDevDebugOverlay"),
]);

afterEach(() => cleanup());
afterAll(async () => {
	delete reactActEnvironment.IS_REACT_ACT_ENVIRONMENT;
	await GlobalRegistrator.unregister();
});

describe("PetDevDebugOverlay", () => {
	test("未激活时不渲染任何 DOM（生产窗口零开销）", () => {
		const view = render(<PetDevDebugOverlay active={false} />);
		expect(view.container.querySelector(".pet-dev-zone")).toBeNull();
	});

	test("激活且有对话面板时渲染对话区虚线框（aria-hidden 纯展示层）", () => {
		let view!: ReturnType<typeof render>;
		act(() => {
			view = render(
				<div className="pet-stage">
					<section className="pet-chat" />
					<PetDevDebugOverlay active={true} />
				</div>,
			);
		});
		const zone = view.container.querySelector(".pet-dev-zone");
		expect(zone).not.toBeNull();
		expect(zone?.getAttribute("aria-hidden")).toBe("true");
		expect(
			view.container.querySelector(".pet-dev-zone__box--chat"),
		).not.toBeNull();
		expect(view.getByText(/对话区/)).not.toBeNull();
	});

	test("激活但窗口缺对话面板时不渲染任何框（缺省不炸）", () => {
		let view!: ReturnType<typeof render>;
		act(() => {
			view = render(
				<div className="pet-stage">
					<PetDevDebugOverlay active={true} />
				</div>,
			);
		});
		expect(
			view.container.querySelector(".pet-dev-zone__box"),
		).toBeNull();
	});
});
