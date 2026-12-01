import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { PetChatPanelProps } from "../src/views/pet/PetChatPanel";

GlobalRegistrator.register({
	url: "http://whalehall-pet-panel.test/",
	width: 320,
	height: 250,
});
const reactActEnvironment = globalThis as typeof globalThis & {
	IS_REACT_ACT_ENVIRONMENT?: boolean;
};
reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

const [{ act, cleanup, fireEvent, render }, { PetChatPanel }] =
	await Promise.all([
		import("@testing-library/react"),
		import("../src/views/pet/PetChatPanel"),
	]);
const { PetChatController } = await import("../src/views/pet/chat");

afterEach(() => cleanup());
afterAll(async () => {
	delete reactActEnvironment.IS_REACT_ACT_ENVIRONMENT;
	await GlobalRegistrator.unregister();
});

function mountPanel(props: Omit<PetChatPanelProps, "controller"> = {}) {
	const started: { requestId: string; text: string }[] = [];
	const controller = new PetChatController({
		startTurn: (input) => {
			started.push(input);
		},
		cancelTurn: () => {},
		reportState: () => {},
	});
	controller.setAvailable(true);
	const view = render(<PetChatPanel controller={controller} {...props} />);
	const input = view.getByLabelText("问点什么，回车发送") as HTMLInputElement;
	return { controller, started, view, input };
}

function chatSection(view: ReturnType<typeof render>): Element {
	const section = view.container.querySelector(".pet-chat");
	if (!section) throw new Error("pet-chat section missing");
	return section;
}

describe("PetChatPanel", () => {
	test("回车提交：清空输入并走 startTurn，不再渲染发送按钮", () => {
		const { started, view, input } = mountPanel();
		expect(view.queryByText("发送")).toBeNull();

		fireEvent.change(input, { target: { value: "帮我查一下知识库" } });
		fireEvent.keyDown(input, { key: "Enter" });

		expect(started).toHaveLength(1);
		expect(started[0]?.text).toBe("帮我查一下知识库");
		expect(input.value).toBe("");
	});

	test("空输入回车不发起轮次", () => {
		const { started, input } = mountPanel();
		fireEvent.change(input, { target: { value: "   " } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(started).toHaveLength(0);
	});
});

describe("PetChatPanel 兼容模式显隐", () => {
	test("默认隐藏（无悬停、无主动内容、无指针）", () => {
		const { view } = mountPanel();
		expect(chatSection(view).getAttribute("data-visible")).toBe("false");
	});

	test("悬停桌宠即显示，移开即隐藏", () => {
		const hovered = mountPanel({ petHovered: true });
		expect(chatSection(hovered.view).getAttribute("data-visible")).toBe(
			"true",
		);
		hovered.view.unmount();
		const idle = mountPanel({ petHovered: false });
		expect(chatSection(idle.view).getAttribute("data-visible")).toBe("false");
	});

	test("指针进入气泡保持显示，移出且无其他信号时隐藏", () => {
		const { view } = mountPanel();
		const section = chatSection(view);
		fireEvent.pointerEnter(section);
		expect(section.getAttribute("data-visible")).toBe("true");
		fireEvent.pointerLeave(section);
		expect(section.getAttribute("data-visible")).toBe("false");
	});

	test("输入框聚焦保持显示，失焦且无其他信号时隐藏", () => {
		const { view, input } = mountPanel();
		fireEvent.focus(input);
		expect(chatSection(view).getAttribute("data-visible")).toBe("true");
		fireEvent.blur(input);
		expect(chatSection(view).getAttribute("data-visible")).toBe("false");
	});

	test("主动心跳出内容即显示，窗口期满且无悬停时消失", async () => {
		const { view, controller } = mountPanel({ proactiveHoldMs: 40 });
		const section = chatSection(view);
		expect(section.getAttribute("data-visible")).toBe("false");
		act(() => {
			controller.enterProactiveTurn("req-proactive-1");
			controller.applyEvent("req-proactive-1", {
				runId: "r1",
				revision: 1,
				event: {
					type: "conversation.message.delta",
					delta: "早上好，今天有 3 个安排。",
				},
			});
			controller.applyEvent("req-proactive-1", {
				runId: "r1",
				revision: 2,
				event: { type: "run.completed" },
			});
		});
		// 出了内容：立即显示
		expect(section.getAttribute("data-visible")).toBe("true");
		// 保持窗口（40ms）期满且无悬停：消失。等待必须包在 act 内——act 退出
		// 时强制排空 React 并发调度队列；bun 单进程并行测试文件会换装 happy-dom
		// 全局，act 外的调度路径可能不执行 commit（定时器回调已跑但渲染不落地）。
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 120));
		});
		expect(section.getAttribute("data-visible")).toBe("false");
	});

	test("主动心跳没有内容：轮次完成即隐藏，不进入保持窗口", () => {
		const { view, controller } = mountPanel({ proactiveHoldMs: 40 });
		const section = chatSection(view);
		act(() => {
			controller.enterProactiveTurn("req-proactive-2");
			controller.applyEvent("req-proactive-2", {
				runId: "r2",
				revision: 1,
				event: { type: "run.completed" },
			});
		});
		expect(section.getAttribute("data-visible")).toBe("false");
	});

	test("非主动轮次进行中保持显示（自己的回答不中途消失）", () => {
		const { view, input } = mountPanel();
		fireEvent.change(input, { target: { value: "帮我看看今天安排" } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(chatSection(view).getAttribute("data-visible")).toBe("true");
	});

	test("显隐变化经 onVisibleChange 上报（调试框据此同隐同显）", () => {
		const seen: boolean[] = [];
		const { view } = mountPanel({
			onVisibleChange: (visible) => seen.push(visible),
		});
		expect(seen).toEqual([false]);
		view.unmount();
		const hovered = mountPanel({
			petHovered: true,
			onVisibleChange: (visible) => seen.push(visible),
		});
		expect(seen).toEqual([false, true]);
		hovered.view.unmount();
	});
});
