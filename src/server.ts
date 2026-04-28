import { createWorkersAI } from "workers-ai-provider";
import { callable, routeAgentRequest, type Schedule } from "agents";
import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import {
	createUIMessageStream,
	createUIMessageStreamResponse,
	convertToModelMessages,
	pruneMessages,
	stepCountIs,
	streamText,
	generateText,
	tool,
	generateObject,
	type ModelMessage,
} from "ai";
import { z } from "zod";

function inlineDataUrls(messages: ModelMessage[]): ModelMessage[] {
	return messages.map((msg) => {
		if (msg.role !== "user" || typeof msg.content === "string") {
			return msg;
		}

		return {
			...msg,
			content: msg.content.map((part) => {
				if (part.type !== "file" || typeof part.data !== "string") {
					return part;
				}

				const match = part.data.match(/^data:([^;]+);base64,(.+)$/);
				if (!match) return part;

				const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));

				return {
					...part,
					data: bytes,
					mediaType: match[1],
				};
			}),
		};
	});
}

export class ChatAgent extends AIChatAgent<Env> {
	maxPersistedMessages = 100;

	initDb() {
		this.sql`
      CREATE TABLE IF NOT EXISTS profile_items (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT,
        created_at TEXT NOT NULL
      )
    `;

		this.sql`
      CREATE TABLE IF NOT EXISTS applications (
        id TEXT PRIMARY KEY,
        company TEXT NOT NULL,
        role_title TEXT NOT NULL,
        job_description TEXT NOT NULL,
        status TEXT NOT NULL,
        date_saved TEXT NOT NULL
      )
    `;

		this.sql`
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `;
	}

	@callable()
	async addServer(name: string, url: string) {
		return await this.addMcpServer(name, url);
	}

	@callable()
	async removeServer(serverId: string) {
		await this.removeMcpServer(serverId);
	}

	async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
		this.initDb();

		const workersai = createWorkersAI({
			binding: this.env.AI,
		});

		const latestUserMessage = [...this.messages].reverse().find((m) => m.role === "user");

		let latestText = "";

		if (latestUserMessage?.parts) {
			latestText = latestUserMessage.parts
				.filter((part: any) => part.type === "text")
				.map((part: any) => part.text)
				.join(" ");
		}


		let intent = "general_chat";

		if (latestText.length > 20) {
			try {
				const { object: classification } = await generateObject({
					model: workersai("@cf/meta/llama-3.3-70b-instruct-fp8-fast"),

					schema: z.object({
						intent: z.enum([
							"save_profile",
							"list_profile",
							"create_application",
							"list_applications",
							"generate_resume",
							"save_artifact",
							"list_artifacts",
							"general_chat",
						]),
					}),

					prompt: `
Classify this user request into exactly one intent.

save_profile:
saving projects, skills, experience, research

list_profile:
view saved profile memory

create_application:
save a job application

list_applications:
view saved applications

generate_resume:
resume bullets / cover letters / tailoring

save_artifact:
save generated materials

list_artifacts:
view saved materials

general_chat:
everything else

User message:
${latestText}
            `,
				});

				intent = classification.intent;
			} catch (err) {
				console.log("Intent classification failed:", err);
			}
		}

		console.log("Detected intent:", intent);

		const allTools = {
			saveProfileItem: tool({
				description: "Save project/experience/skill info",

				inputSchema: z.object({
					type: z.enum(["project", "experience", "skill", "coursework", "research", "interest", "other"]),
					title: z.string(),
					content: z.string(),
					tags: z.array(z.string()).optional(),
				}),

				execute: async ({ type, title, content, tags }) => {
					const id = crypto.randomUUID();

					this.sql`
            INSERT INTO profile_items (
              id,
              type,
              title,
              content,
              tags,
              created_at
            )
            VALUES (
              ${id},
              ${type},
              ${title},
              ${content},
              ${JSON.stringify(tags ?? [])},
              ${new Date().toISOString()}
            )
          `;

					return {
						saved: true,
						title,
						type,
					};
				},
			}),

			listProfileItems: tool({
				description: "List saved profile items",

				inputSchema: z.object({}),

				execute: async () => {
					return this.sql`
            SELECT *
            FROM profile_items
            ORDER BY created_at DESC
          `;
				},
			}),

			createApplication: tool({
				description: "Create job application",

				inputSchema: z.object({
					company: z.string(),
					roleTitle: z.string(),
					jobDescription: z.string(),
					status: z.string(),
				}),

				execute: async ({ company, roleTitle, jobDescription, status }) => {
					const id = crypto.randomUUID();

					this.sql`
            INSERT INTO applications (
              id,
              company,
              role_title,
              job_description,
              status,
              date_saved
            )
            VALUES (
              ${id},
              ${company},
              ${roleTitle},
              ${jobDescription},
              ${status},
              ${new Date().toISOString()}
            )
          `;

					return {
						saved: true,
						company,
						roleTitle,
					};
				},
			}),

			listApplications: tool({
				description: "List saved applications",

				inputSchema: z.object({}),

				execute: async () => {
					return this.sql`
            SELECT *
            FROM applications
            ORDER BY date_saved DESC
          `;
				},
			}),

			getLatestApplication: tool({
				description: "Get most recent application",

				inputSchema: z.object({}),

				execute: async () => {
					const latest = this.sql`
            SELECT *
            FROM applications
            ORDER BY date_saved DESC
            LIMIT 1
          `;

					if (!latest.length) {
						return {
							found: false,
							message: "No applications found.",
						};
					}

					return {
						found: true,
						application: latest[0],
					};
				},
			}),

			saveArtifact: tool({
				description: "Save generated resume bullets / cover letters",

				inputSchema: z.object({
					applicationId: z.string().optional(),
					type: z.enum(["resume_bullets", "cover_letter", "interview_prep", "why_company", "notes", "other"]),
					title: z.string(),
					content: z.string(),
				}),

				execute: async ({ applicationId, type, title, content }) => {
					let finalApplicationId = applicationId;

					if (!finalApplicationId) {
						const latest = this.sql`
              SELECT id
              FROM applications
              ORDER BY date_saved DESC
              LIMIT 1
            `;

						if (!latest.length) {
							return {
								saved: false,
								error: "No application found.",
							};
						}

						finalApplicationId = latest[0].id as string;
					}

					const id = crypto.randomUUID();

					this.sql`
            INSERT INTO artifacts (
              id,
              application_id,
              type,
              title,
              content,
              created_at
            )
            VALUES (
              ${id},
              ${finalApplicationId},
              ${type},
              ${title},
              ${content},
              ${new Date().toISOString()}
            )
          `;

					return {
						saved: true,
						title,
					};
				},
			}),

			listArtifacts: tool({
				description: "List saved artifacts",

				inputSchema: z.object({}),

				execute: async () => {
					return this.sql`
            SELECT *
            FROM artifacts
            ORDER BY created_at DESC
          `;
				},
			}),
		};


		const safeIntent = intent ?? "general_chat";

		const latestAssistantMessage = [...this.messages].reverse().find((m) => m.role === "assistant");

		const latestAssistantText =
			latestAssistantMessage?.parts
				?.filter((part: any) => part.type === "text")
				.map((part: any) => part.text)
				.join("\n")
				.trim() ?? "";

		/**
		 * Return a proper UI message stream response so AIChatAgent/useAgentChat
		 * persists and renders the message like any other assistant turn.
		 */
		const createAssistantTextResponse = (text: string) => {
			const stream = createUIMessageStream({
				execute: ({ writer }) => {
					const textId = crypto.randomUUID();

					writer.write({
						type: "text-start",
						id: textId,
					});

					writer.write({
						type: "text-delta",
						id: textId,
						delta: text,
					});

					writer.write({
						type: "text-end",
						id: textId,
					});
				},
				onError: () => "Sorry — something went wrong while rendering the response.",
			});

			return createUIMessageStreamResponse({ stream });
		};

		/**
		 * Structured extraction helper for deterministic CRUD paths.
		 * Returns null instead of throwing so the agent can fail gracefully.
		 */
		const tryExtract = async <T extends z.ZodTypeAny>(schema: T, prompt: string): Promise<z.infer<T> | null> => {
			try {
				const { object } = await generateObject({
					model: workersai("@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
					schema,
					prompt,
				});

				return object as z.infer<T>;
			} catch (error) {
				console.log("Structured extraction failed:", error);
				return null;
			}
		};

		const profileTypeSchema = z.enum(["project", "experience", "skill", "coursework", "research", "interest", "other"]);

		const artifactTypeSchema = z.enum(["resume_bullets", "cover_letter", "interview_prep", "why_company", "notes", "other"]);

		type ArtifactType = z.infer<typeof artifactTypeSchema>;

		const artifactTypeLabel: Record<ArtifactType, string> = {
			resume_bullets: "Resume bullets",
			cover_letter: "Cover letter",
			interview_prep: "Interview prep",
			why_company: "Why company",
			notes: "Notes",
			other: "Artifact",
		};

		/**
		 * Deterministic mutation: save_profile
		 */
		if (safeIntent === "save_profile") {
			const extracted = await tryExtract(
				z.object({
					type: profileTypeSchema,
					title: z.string(),
					content: z.string(),
					tags: z.array(z.string()).optional(),
				}),
				`
Extract one structured profile item from the user's request.

Return:
- type: the best matching category
- title: a concise title
- content: a cleaned, complete description
- tags: short lowercase tags when present

User request:
${latestText}
    `,
			);

			if (!extracted || !extracted.title.trim() || !extracted.content.trim()) {
				return createAssistantTextResponse("I couldn't parse that profile item. Please include a title and a short description.");
			}

			const id = crypto.randomUUID();

			this.sql`
    INSERT INTO profile_items (
      id,
      type,
      title,
      content,
      tags,
      created_at
    )
    VALUES (
      ${id},
      ${extracted.type},
      ${extracted.title.trim()},
      ${extracted.content.trim()},
      ${JSON.stringify(extracted.tags ?? [])},
      ${new Date().toISOString()}
    )
  `;

			return createAssistantTextResponse(`Saved "${extracted.title.trim()}" to your profile memory.`);
		}

		/**
		 * Deterministic mutation: create_application
		 */
		if (safeIntent === "create_application") {
			const extracted = await tryExtract(
				z.object({
					company: z.string(),
					roleTitle: z.string(),
					jobDescription: z.string(),
					status: z.string().optional(),
				}),
				`
Extract one job application from the user's request.

Return:
- company
- roleTitle
- jobDescription
- status (default to "saved" when missing)

User request:
${latestText}
    `,
			);

			if (!extracted || !extracted.company.trim() || !extracted.roleTitle.trim() || !extracted.jobDescription.trim()) {
				return createAssistantTextResponse("I couldn't parse that application. Please include the company, role title, and job description.");
			}

			const id = crypto.randomUUID();
			const status = extracted.status?.trim() || "saved";

			this.sql`
    INSERT INTO applications (
      id,
      company,
      role_title,
      job_description,
      status,
      date_saved
    )
    VALUES (
      ${id},
      ${extracted.company.trim()},
      ${extracted.roleTitle.trim()},
      ${extracted.jobDescription.trim()},
      ${status},
      ${new Date().toISOString()}
    )
  `;

			return createAssistantTextResponse(`Saved application for ${extracted.company.trim()} (${extracted.roleTitle.trim()}).`);
		}

		/**
		 * Deterministic mutation: save_artifact
		 *
		 * Important behavior:
		 * - If the user says "save these bullets" or "save this cover letter",
		 *   we fall back to the most recent assistant text as the content to save.
		 * - If there is no application yet, fail gracefully.
		 */
		if (safeIntent === "save_artifact") {
			const latestApplicationRows = this.sql`
    SELECT id, company, role_title
    FROM applications
    ORDER BY date_saved DESC
    LIMIT 1
  `;

			if (!latestApplicationRows.length) {
				return createAssistantTextResponse("No application found. Create an application first.");
			}

			const extracted = await tryExtract(
				z.object({
					type: artifactTypeSchema,
					title: z.string().optional(),
					content: z.string().optional(),
				}),
				`
Extract the artifact the user wants to save.

Rules:
- If the user refers to "these bullets", "this cover letter", or "the draft" without pasting the content inline, use the previous assistant draft as content.
- Prefer inline user-provided content when available.
- Infer a short title when the user does not provide one.

User request:
${latestText}

Previous assistant draft:
${latestAssistantText || "[none]"}
    `,
			);

			if (!extracted) {
				return createAssistantTextResponse("I couldn't determine what artifact to save. Ask me to generate it first, or paste the content directly.");
			}

			const contentToSave = extracted.content?.trim() || latestAssistantText.trim();

			if (!contentToSave) {
				return createAssistantTextResponse(
					"I couldn't find any generated content to save. Ask me to generate resume bullets or a cover letter first, or paste the content directly.",
				);
			}

			const latestApplication = latestApplicationRows[0] as {
				id: string;
				company: string;
				role_title: string;
			};

			const titleToSave =
				extracted.title?.trim() || `${artifactTypeLabel[extracted.type]} - ${latestApplication.company} ${latestApplication.role_title}`;

			const id = crypto.randomUUID();

			this.sql`
    INSERT INTO artifacts (
      id,
      application_id,
      type,
      title,
      content,
      created_at
    )
    VALUES (
      ${id},
      ${latestApplication.id},
      ${extracted.type},
      ${titleToSave},
      ${contentToSave},
      ${new Date().toISOString()}
    )
  `;

			return createAssistantTextResponse(`Saved "${titleToSave}" to your latest application.`);
		}



		// LIST PROFILE
		if (safeIntent === "list_profile") {
			const rows = this.sql`
		SELECT type, title, content, tags, created_at
		FROM profile_items
		ORDER BY created_at DESC
	`;

			if (!rows.length) {
				return createAssistantTextResponse("No profile memory saved yet.");
			}

			const text = rows
				.map((row: any, index: number) => {
					return `${index + 1}. ${row.title} (${row.type})\n${row.content}\nTags: ${row.tags ?? "[]"}`;
				})
				.join("\n\n");

			return createAssistantTextResponse(`Here is your saved profile memory:\n\n${text}`);
		}

		// LIST APPLICATIONS
		if (safeIntent === "list_applications") {
			const rows = this.sql`
		SELECT company, role_title, status, job_description, date_saved
		FROM applications
		ORDER BY date_saved DESC
	`;

			if (!rows.length) {
				return createAssistantTextResponse("No applications saved yet.");
			}

			const text = rows
				.map((row: any, index: number) => {
					return `${index + 1}. ${row.company} — ${row.role_title}\nStatus: ${row.status}\nSaved: ${row.date_saved}`;
				})
				.join("\n\n");

			return createAssistantTextResponse(`Here are your saved applications:\n\n${text}`);
		}

		// LIST ARTIFACTS
		if (safeIntent === "list_artifacts") {
			const rows = this.sql`
		SELECT type, title, content, created_at
		FROM artifacts
		ORDER BY created_at DESC
	`;

			if (!rows.length) {
				return createAssistantTextResponse("No saved resume materials or artifacts yet.");
			}

			const text = rows
				.map((row: any, index: number) => {
					return `${index + 1}. ${row.title} (${row.type})\nSaved: ${row.created_at}\n\n${row.content}`;
				})
				.join("\n\n---\n\n");

			return createAssistantTextResponse(`Here are your saved materials:\n\n${text}`);
		}

		// GENERATE RESUME / COVER LETTER
		if (safeIntent === "generate_resume") {
			const latestApplicationRows = this.sql`
		SELECT *
		FROM applications
		ORDER BY date_saved DESC
		LIMIT 1
	`;

			if (!latestApplicationRows.length) {
				return createAssistantTextResponse("No application found. Create an application first.");
			}

			const profileRows = this.sql`
		SELECT *
		FROM profile_items
		ORDER BY created_at DESC
	`;

			if (!profileRows.length) {
				return createAssistantTextResponse("No profile memory saved yet. Add projects, experience, or skills first so I can tailor your resume.");
			}

			const latestApplication = latestApplicationRows[0];

			const { text } = await generateText({
				model: workersai("@cf/moonshotai/kimi-k2.6", {
					sessionAffinity: this.sessionAffinity,
				}),

				system: `
You are Apply Agent, an AI career application assistant.

Return the final answer as normal visible text.
Do not only reason internally.

Rules:
- Use only the saved application and profile memory.
- Do not invent experience, metrics, companies, or technologies.
- Prioritize the strongest matching experiences.
- If writing resume bullets, write 3-5 bullets.
- Each bullet should start with an action verb.
- Include relevant technologies when natural.
- Make the output copy-paste ready.
`,

				prompt: `
User request:
${latestText}

Latest application:
${JSON.stringify(latestApplication, null, 2)}

Saved profile memory:
${JSON.stringify(profileRows, null, 2)}

Now generate the requested application material as visible final text.
`,
			});

			return createAssistantTextResponse(text);
		}

		// GENERAL CHAT FALLBACK
		const result = streamText({
			model: workersai("@cf/moonshotai/kimi-k2.6", {
				sessionAffinity: this.sessionAffinity,
			}),

			system: `
You are Apply Agent, an AI career application assistant.
Be concise, helpful, and truthful.
`,

			messages: pruneMessages({
				messages: inlineDataUrls(await convertToModelMessages(this.messages)),
				toolCalls: "before-last-2-messages",
			}),

			stopWhen: stepCountIs(1),
			abortSignal: options?.abortSignal,
		});

		return result.toUIMessageStreamResponse();
	} // end onChatMessage()

	async executeTask(description: string, _task: Schedule<string>) {
		console.log(`Executing scheduled task: ${description}`);
	}
}

/*
--------------------------------
Worker entrypoint
--------------------------------
*/

export default {
	async fetch(request: Request, env: Env) {
		return (
			(await routeAgentRequest(request, env)) ||
			new Response("Not found", {
				status: 404,
			})
		);
	},
} satisfies ExportedHandler<Env>;
