import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorCategory, ErrorDomain, MastraError } from "@mastra/core/error";
import {
	type ActivityReflectionInvalidAnswer,
	type ActivityReflectionWorkflowDriverInput,
	type ActivityReflectionWorkflowOutcome,
	createActivityReflectionWorkflow,
	isActivityReflectionStructuredOutputFailure,
	settleActivityReflectionAnswer,
} from "../src/agent/mastra-host/activity-reflection-workflow";
import { AGENT_HOST_PROTOCOL_VERSION } from "../src/agent/mastra-host/protocol";
import { AgentHostRuntime } from "../src/agent/mastra-host/runtime";
import type {
	HostRequestPeer,
	ProtocolWriter,
} from "../src/agent/mastra-host/transport";

const USER_PROMPT =
	'COMPRESSED_ACTIVITY_EVENTS_JSON=[{"time":"时间未知","tools":"synthetic","message":"synthetic observation"}]\nACTIVITY_CONTEXT_JSON={}';

const STRUCTURED_OUTPUT_FAILURE_IDS = [
	"STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED",
	"STRUCTURED_OUTPUT_OBJECT_UNDEFINED",
	"STRUCTURED_OUTPUT_TRUNCATED",
] as const;

type StructuredOutputFailureId = (typeof STRUCTURED_OUTPUT_FAILURE_IDS)[number];

type ExecuteDriver = (
	input: ActivityReflectionWorkflowDriverInput,
) => Promise<ActivityReflectionWorkflowOutcome>;

function mastraError(id: StructuredOutputFailureId) {
	return new MastraError({
		domain: ErrorDomain.AGENT,
		category: ErrorCategory.SYSTEM,
		id,
		text: "Structured output is unusable.",
	});
}

function driverInput(
	overrides: Partial<ActivityReflectionWorkflowDriverInput> = {},
): ActivityReflectionWorkflowDriverInput {
	return {
		invocationId: "activity-reflection-invocation",
		requestId: "window-request",
		signalSegmentIds: ["segment-1"],
		candidateActivities: ["other_unknown"],
		userPrompt: USER_PROMPT,
		abortSignal: new AbortController().signal,
		...overrides,
	};
}

/**
 * A real runtime whose reflection model is a stand-in: the test decides what the
 * model's answer resolves to or rejects with. The workflow, its schemas and the
 * outcome handling are the real ones.
 */
async function createRuntimeWithReflectionModel(
	answer: () => Promise<unknown>,
) {
	const peer: HostRequestPeer = {
		async requestHost<TResult>(): Promise<TResult> {
			throw new Error("The reflection test must not issue host calls.");
		},
		subscribeRelay: () => () => {},
	};
	const writer: ProtocolWriter = { async write() {} };
	const runtime = new AgentHostRuntime(peer, writer, { now: () => 1_000 });
	await runtime.dispatch({
		protocolVersion: AGENT_HOST_PROTOCOL_VERSION,
		type: "request",
		requestId: "initialize",
		method: "runtime.initialize",
		params: {
			protocolVersion: AGENT_HOST_PROTOCOL_VERSION,
			model: { provider: "test", modelId: "test-model" },
			planningModel: {
				provider: "test-planning",
				modelId: "test-planning-model",
			},
			reflectionModel: {
				provider: "test-reflection",
				modelId: "test-reflection-model",
			},
		},
	});
	const execute = Reflect.get(
		runtime,
		"executeActivityReflectionWorkflow",
	) as ExecuteDriver;
	Reflect.set(runtime, "agents", {
		activityReflectionWorkflow: createActivityReflectionWorkflow((input) =>
			execute.call(runtime, input),
		),
		activityReflection: { stream: async () => ({ object: answer() }) },
		activityReflectionSkillCatalog: {
			getSkill: async () => ({ instructions: "规则" }),
		},
	});
	Reflect.set(runtime, "reflectionRelay", {
		runInContext: async <TResult>(
			_context: unknown,
			operation: () => Promise<TResult>,
		): Promise<TResult> => operation(),
	});
	return { runtime, execute };
}

/** Runs `reflection.analyze` the way Bun's bridge calls it. */
async function analyzeWithModelAnswer(
	answer: () => Promise<unknown>,
	candidateActivities: string[],
): Promise<unknown> {
	const { runtime } = await createRuntimeWithReflectionModel(answer);
	return runtime.dispatch({
		protocolVersion: AGENT_HOST_PROTOCOL_VERSION,
		type: "request",
		requestId: "reflection-request",
		method: "reflection.analyze",
		params: {
			invocationId: "activity-reflection-invocation",
			requestId: "window-request",
			signalSegmentIds: ["segment-1"],
			candidateActivities,
			userPrompt: USER_PROMPT,
		},
	});
}

/** The error the incident left in the sidecar log: an activity outside the only candidate. */
function outsideCandidatesFailure() {
	return new MastraError({
		domain: ErrorDomain.AGENT,
		category: ErrorCategory.SYSTEM,
		id: "STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED",
		text: 'Structured output validation failed: - events.0.activity: Invalid input: expected "other_unknown"',
		details: { value: '{"events":[{"action":"PRIVATE ANSWER TEXT"}]}' },
	});
}

describe("activity reflection structured-output failures", () => {
	// The host's diagnostic sink resolves below HOME; point it at an empty
	// directory so no test appends to the developer's real sidecar-diag.log. The
	// sink only appends, so the folder it writes into has to exist.
	let home: string | undefined;
	let isolatedHome = "";

	beforeEach(() => {
		home = process.env.HOME;
		isolatedHome = mkdtempSync(join(tmpdir(), "whalehall-reflection-output-"));
		process.env.HOME = isolatedHome;
		mkdirSync(
			join(
				isolatedHome,
				"Library/Application Support/com.seago.whalehall/dev/local",
			),
			{ recursive: true },
		);
	});

	afterEach(() => {
		if (home === undefined) delete process.env.HOME;
		else process.env.HOME = home;
		rmSync(isolatedHome, { recursive: true, force: true });
	});

	function isolatedSidecarDiagPath(): string {
		return join(
			isolatedHome,
			"Library/Application Support/com.seago.whalehall/dev/local/sidecar-diag.log",
		);
	}

	function isolatedSidecarDiag(): string {
		return readFileSync(isolatedSidecarDiagPath(), "utf8");
	}

	test("recognises the failures Mastra raises for an unusable model answer", () => {
		for (const id of STRUCTURED_OUTPUT_FAILURE_IDS) {
			expect(isActivityReflectionStructuredOutputFailure(mastraError(id))).toBe(
				true,
			);
			// A Workflow hands a failed step's error on as a plain copy.
			expect(
				isActivityReflectionStructuredOutputFailure({
					message: "Structured output is unusable.",
					code: id,
				}),
			).toBe(true);
		}
	});

	test("does not mistake a provider failure or a same-worded message for one", () => {
		expect(
			isActivityReflectionStructuredOutputFailure(
				new MastraError({
					domain: ErrorDomain.AGENT,
					category: ErrorCategory.THIRD_PARTY,
					id: "AI_APICALL_ERROR",
					text: "The relay answered 429.",
				}),
			),
		).toBe(false);
		expect(
			isActivityReflectionStructuredOutputFailure({
				code: "MODEL_RELAY_UNAVAILABLE",
				message: "Activity reflection timed out.",
			}),
		).toBe(false);
		expect(
			isActivityReflectionStructuredOutputFailure(
				new Error(
					'Structured output validation failed: - events.0.activity: Invalid input: expected "other_unknown"',
				),
			),
		).toBe(false);
		expect(
			isActivityReflectionStructuredOutputFailure(
				"STRUCTURED_OUTPUT_TRUNCATED",
			),
		).toBe(false);
		expect(isActivityReflectionStructuredOutputFailure(null)).toBe(false);
	});

	test("returns the model's answer when it satisfies the schema", async () => {
		const result = await analyzeWithModelAnswer(
			async () => ({
				events: [
					{
						action: "推测：正在进行编程",
						activity: "development",
						goal_relevance: "direct",
						confidence: 0.7,
						reason_codes: ["fixture"],
						evidence: ["测试证据"],
						signal_segment_ids: ["segment-1"],
						started_at_ms: null,
						ended_at_ms: null,
					},
				],
				score: 0.7,
				score_reason: "目标直接相关，强交叉证据，持续约 1 分钟，计 0.70 分",
			}),
			["development"],
		);
		expect(result).toMatchObject({
			events: [{ action: "推测：正在进行编程", activity: "development" }],
			score: 0.7,
		});
	});

	test("reports an answer outside the per-event candidates as invalid output", async () => {
		// A window whose only candidate is other_unknown, and a model that labels
		// its event as development: the strict strategy rejects the answer.
		let error: unknown;
		try {
			await analyzeWithModelAnswer(async () => {
				throw outsideCandidatesFailure();
			}, ["other_unknown"]);
		} catch (caught) {
			error = caught;
		}
		expect(error).toMatchObject({
			name: "AgentHostRuntimeError",
			payload: { code: "ACTIVITY_OUTPUT_INVALID" },
		});
		// A dropped answer no longer reaches the host's error log, so its reason
		// is recorded on its own line: the failure's id and Mastra's message, never
		// the answer itself.
		const log = isolatedSidecarDiag();
		expect(log.trim().split("\n")).toHaveLength(1);
		expect(log).toMatch(
			/^\d{4}-\d{2}-\d{2}T[\d:.]+Z reflection-output-invalid id=STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED Structured output validation failed: - events\.0\.activity: Invalid input: expected "other_unknown"\n$/,
		);
	});

	test.each(STRUCTURED_OUTPUT_FAILURE_IDS)(
		"reports %s as invalid output instead of failing the workflow",
		async (id) => {
			const { runtime, execute } = await createRuntimeWithReflectionModel(
				async () => {
					throw mastraError(id);
				},
			);
			expect(await execute.call(runtime, driverInput())).toEqual({
				kind: "invalid-output",
			});
			expect(isolatedSidecarDiag()).toContain(
				`reflection-output-invalid id=${id} Structured output is unusable.\n`,
			);
		},
	);

	test("still fails the workflow on a provider failure", async () => {
		let error: unknown;
		try {
			await analyzeWithModelAnswer(async () => {
				throw new Error("The relay answered 429.");
			}, ["other_unknown"]);
		} catch (caught) {
			error = caught;
		}
		expect(error).toBeInstanceOf(Error);
		expect(error).not.toMatchObject({
			payload: { code: "ACTIVITY_OUTPUT_INVALID" },
		});
		expect(isolatedSidecarDiag()).not.toContain("reflection-output-invalid");
	});

	test("does not count a cancelled call as a dropped answer", async () => {
		// A cancelled run re-throws whatever its answer rejects with.
		const { runtime, execute } = await createRuntimeWithReflectionModel(
			async () => {
				throw mastraError("STRUCTURED_OUTPUT_OBJECT_UNDEFINED");
			},
		);
		let error: unknown;
		try {
			await execute.call(
				runtime,
				driverInput({ abortSignal: AbortSignal.abort() }),
			);
		} catch (caught) {
			error = caught;
		}
		expect(error).toBeInstanceOf(MastraError);
		expect((error as { id?: unknown }).id).toBe(
			"STRUCTURED_OUTPUT_OBJECT_UNDEFINED",
		);
		expect(existsSync(isolatedSidecarDiagPath())).toBe(false);
	});

	test("passes the failure's id and message to the report, without the answer", async () => {
		const reported: ActivityReflectionInvalidAnswer[] = [];
		const outcome = await settleActivityReflectionAnswer(
			{ object: Promise.reject(outsideCandidatesFailure()) },
			new AbortController().signal,
			["segment-1"],
			["other_unknown"],
			(failure) => reported.push(failure),
		);
		expect(outcome).toEqual({ kind: "invalid-output" });
		expect(reported).toEqual([
			{
				id: "STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED",
				message:
					'Structured output validation failed: - events.0.activity: Invalid input: expected "other_unknown"',
			},
		]);
	});
});
