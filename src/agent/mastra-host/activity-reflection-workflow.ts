import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import {
	activityReflectionActivitySchema,
	activityReflectionModelOutputSchema,
	createActivityReflectionRuntimeOutputSchema,
	MAX_ACTIVITY_REFLECTION_PROMPT_CHARACTERS,
	normalizeActivityReflectionProviderOutput,
} from "../activity-reflection-prompt";

/**
 * The input is a complete prompt built by the desktop client. It remains in
 * local Bun/Sidecar memory only; the remote relay receives the resulting
 * OpenAI-compatible model request and owns no prompt policy or aggregation.
 */
export const activityReflectionWorkflowInputSchema = z
	.object({
		invocationId: z.string().trim().min(1).max(256),
		requestId: z.string().trim().min(1).max(128),
		userPrompt: z
			.string()
			.min(1)
			.max(MAX_ACTIVITY_REFLECTION_PROMPT_CHARACTERS),
		signalSegmentIds: z
			.array(z.string().regex(/^segment-[1-9][0-9]*$/u))
			.min(1)
			.max(64),
		candidateActivities: z
			.array(activityReflectionActivitySchema)
			.min(1)
			.max(12),
	})
	.strict();

export const activityReflectionWorkflowOutcomeSchema = z.discriminatedUnion(
	"kind",
	[
		z
			.object({
				kind: z.literal("completed"),
				modelOutput: activityReflectionModelOutputSchema,
			})
			.strict(),
		z.object({ kind: z.literal("invalid-output") }).strict(),
	],
);

export type ActivityReflectionWorkflowInput = z.infer<
	typeof activityReflectionWorkflowInputSchema
>;
export type ActivityReflectionWorkflowOutcome = z.infer<
	typeof activityReflectionWorkflowOutcomeSchema
>;

export interface ActivityReflectionWorkflowDriverInput
	extends ActivityReflectionWorkflowInput {
	abortSignal: AbortSignal;
}

export type ActivityReflectionWorkflowDriver = (
	input: ActivityReflectionWorkflowDriverInput,
) => Promise<ActivityReflectionWorkflowOutcome>;

/**
 * Mastra raises these when the model's answer cannot satisfy the structured
 * output schema: the answer missed the schema, was cut off (`length` or
 * `content-filter`), or gave no object at all. They describe this one answer
 * rather than the provider or the relay, so the caller reports invalid output
 * instead of a failed workflow.
 */
const STRUCTURED_OUTPUT_FAILURE_IDS: ReadonlySet<string> = new Set([
	"STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED",
	"STRUCTURED_OUTPUT_OBJECT_UNDEFINED",
	"STRUCTURED_OUTPUT_TRUNCATED",
]);

/**
 * The id of the structured-output failure Mastra raised for `error`, or null.
 * Mastra raises a `MastraError` whose `id` names the failure; its workflow
 * engine hands the same failure on as a record under `code`.
 */
function structuredOutputFailureId(error: unknown): string | null {
	if (typeof error !== "object" || error === null) return null;
	const { id, code } = error as { id?: unknown; code?: unknown };
	for (const value of [id, code]) {
		if (typeof value === "string" && STRUCTURED_OUTPUT_FAILURE_IDS.has(value)) {
			return value;
		}
	}
	return null;
}

export function isActivityReflectionStructuredOutputFailure(
	error: unknown,
): boolean {
	return structuredOutputFailureId(error) !== null;
}

/** What is reported about a dropped answer: the failure's id and Mastra's message, which names the schema path but never the answer. */
export interface ActivityReflectionInvalidAnswer {
	id: string;
	message: string;
}

/**
 * Reads the answer of one strict structured call and judges it against the
 * runtime contract.
 */
export async function settleActivityReflectionAnswer(
	result: { object: Promise<unknown> },
	abortSignal: AbortSignal,
	signalSegmentIds: ActivityReflectionWorkflowInput["signalSegmentIds"],
	candidateActivities: ActivityReflectionWorkflowInput["candidateActivities"],
	onInvalidAnswer?: (failure: ActivityReflectionInvalidAnswer) => void,
): Promise<ActivityReflectionWorkflowOutcome> {
	let modelObject: unknown;
	try {
		modelObject = await result.object;
	} catch (error) {
		// A cancelled call says nothing about the answer.
		if (abortSignal.aborted) throw error;
		// Under the strict strategy Mastra rejects `object` when the answer misses
		// the schema. Left as a workflow failure, Bun retries the same window
		// without an end and every later window waits behind it.
		const id = structuredOutputFailureId(error);
		if (id !== null) {
			onInvalidAnswer?.({ id, message: failureMessage(error) });
			return { kind: "invalid-output" as const };
		}
		throw error;
	}
	const runtimeOutput = createActivityReflectionRuntimeOutputSchema(
		signalSegmentIds,
		candidateActivities,
	).safeParse(normalizeActivityReflectionProviderOutput(modelObject));
	if (!runtimeOutput.success) return { kind: "invalid-output" as const };
	const modelOutput = activityReflectionModelOutputSchema.safeParse(
		runtimeOutput.data,
	);
	if (!modelOutput.success) return { kind: "invalid-output" as const };
	return { kind: "completed" as const, modelOutput: modelOutput.data };
}

function failureMessage(error: unknown): string {
	const message = (error as { message?: unknown }).message;
	return typeof message === "string" ? message.slice(0, 300) : "";
}

export const activityReflectionWorkflowId = "activity-reflection";
export const activityReflectionWorkflowStepId = "invoke-reflection-model";

/**
 * A no-persistence Mastra workflow that performs one structured model call.
 * It has no Tools, Memory, Agent run, or snapshot. Prompt construction and
 * final result normalization both stay in the desktop client.
 */
export function createActivityReflectionWorkflow(
	driver: ActivityReflectionWorkflowDriver,
) {
	const invokeReflectionModel = createStep({
		id: activityReflectionWorkflowStepId,
		inputSchema: activityReflectionWorkflowInputSchema,
		outputSchema: activityReflectionWorkflowOutcomeSchema,
		execute: async ({ inputData, abortSignal }) =>
			driver({ ...inputData, abortSignal }),
	});

	return createWorkflow({
		id: activityReflectionWorkflowId,
		inputSchema: activityReflectionWorkflowInputSchema,
		outputSchema: activityReflectionWorkflowOutcomeSchema,
		options: {
			// The raw-data-bearing prompt and model output are live-only client
			// data. The durable activity receipt is written later by Bun after
			// deterministic validation.
			shouldPersistSnapshot: () => false,
		},
	})
		.then(invokeReflectionModel)
		.commit();
}

export type ActivityReflectionWorkflow = ReturnType<
	typeof createActivityReflectionWorkflow
>;
