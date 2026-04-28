# PROMPTS.md



## 1) Architecture Planning

### Prompt: Choose architecture before coding
I’m starting from Cloudflare’s `Build a Chat Agent` starter template.

I want to build an AI job application assistant that supports:
- persistent user memory
- job application tracking
- resume bullet generation
- cover letter generation
- saved artifacts

Compare these two architectures:

1. Fully tool-driven CRUD writes
2. Intent classification + deterministic database writes + Llm generation layer

Recommend the better architecture for reliability on Cloudflare Agents.

Constraints:
- Must use Cloudflare Agents
- Must use persistent state
- Must avoid unnecessary tool loops
- Do not write code yet

Return:
- architecture recommendation
- tradeoffs
- phased implementation plan

---

### Prompt: Design database schema
Design a SQLite schema for my Cloudflare Agent.

I need tables for:
- profile_items
- applications
- artifacts

Requirements:
- UUID ids
- timestamps
- profile items store experience/projects/skills
- applications store company/job description/status
- artifacts store generated resume bullets/cover letters

Return only:
- schema
- initDb() function

---

## 2) Backend Implementation

### Prompt: Add database initialization
Modify only `server.ts`.

Add:
- initDb()
- table creation
- call initialization inside onChatMessage()

Constraints:
- preserve existing Cloudflare code
- do not modify unrelated files

Return:
- exact code changes
- manual test steps

---

### Prompt: Build intent classifier
Modify only `server.ts`.

Create an intent classifier using `generateObject`.

Supported intents:
- save_profile
- list_profile
- create_application
- list_applications
- generate_resume
- save_artifact
- list_artifacts
- general_chat

Requirements:
- classify only latest user message
- fallback safely

Return:
- classifier code only

---

### Prompt: Extract structured profile data
Modify only `server.ts`.

Build structured extraction for profile items.

Extract:
- type
- title
- content
- tags

Example inputs:
- Save my ML research project
- Add my backend internship
- Save Docker as a skill

Return:
- extraction schema
- extraction function only

---

### Prompt: Implement save_profile flow
Modify only `server.ts`.

Implement deterministic profile saving flow:

1. classify intent  
2. extract structured data  
3. save to database  
4. return confirmation message  

Do NOT use tool calls.

Return:
- exact code block
- test prompt

---

### Prompt: Implement create_application flow
Modify only `server.ts`.

Save job applications with:

- company
- role
- job description
- status

Requirements:
- default status = saved
- direct DB write
- no tool loops

Return:
- implementation block
- test prompt

---

### Prompt: Implement artifact saving
Modify only `server.ts`.

Allow users to save:
- resume bullets
- cover letters
- notes

Requirements:
- use latest assistant response if no content is pasted
- attach artifact to latest application

Return:
- implementation block

---

## 3) Resume Generation

### Prompt: Generate resume bullets
Modify only `server.ts`.

Build resume generation flow:

1. fetch latest application  
2. fetch profile items  
3. call model once  
4. return final visible text  

Requirements:
- no hallucinated experience
- use only saved profile data
- return 3–5 bullets

Return:
- implementation block

---

### Prompt: Generate cover letters
Modify only `server.ts`.

Use:
- latest application
- saved profile data

Generate:
- concise cover letter

Requirements:
- no fake experience
- professional tone

Return:
- implementation block

---

## 4) Debugging Issues

---

### Prompt: Fix repeated tool execution
I have a bug:

Expected:
- tool runs once

Actual:
- tool runs repeatedly and creates duplicate rows

Context:
- using `stopWhen`
- using `prepareStep`

Identify:
- root cause
- proper fix

Do not suggest random retries.

---

### Prompt: Fix missing final response
Problem:

The model completes reasoning but no visible response appears.

Expected:
- final resume bullets

Actual:
- reasoning only

Analyze:
- streamText issue?
- UI rendering issue?
- wrong response format?

Return:
- root cause
- exact fix

---

### Prompt: Fix TypeScript response issue
I’m getting:

Property 'content' does not exist on type UIMessage

Fix this using proper Cloudflare/Vercel AI SDK patterns.

Return:
- exact replacement code

---

### Prompt: Fix repeated assistant loops
The model keeps repeating steps instead of returning final output.

Review:
- stopWhen
- prepareStep
- tool availability

Return:
- root cause
- fix

---

## 5) Frontend Improvements

### Prompt: Show reasoning UI
Modify only `app.tsx`.

Add:
- collapsible reasoning block
- preserve normal assistant messages
- preserve tool messages

Return:
- exact JSX changes

---

### Prompt: Change user bubble styling
Modify only `app.tsx`.

Change user chat bubble:
- blue background
- white text

Do not modify assistant styling.

Return:
- minimal diff

---

## 6) Testing

### Prompt: Create manual test plan
Create end-to-end test prompts for:

- saving profile data
- creating application
- generating bullets
- saving artifacts

Return:
- exact user messages to paste into chat

---

### Prompt: Add automated tests
Write Vitest tests for:

- save_profile
- create_application
- save_artifact
- generate_resume
- empty state handling

Return:
- test files
- run instructions

---

## 7) Final Repo Documentation

### Prompt: Generate README
Create a README for `cf_ai_apply_agent`.

Include:
- project overview
- architecture
- setup instructions
- deployment instructions
- sample prompts

Return:
- full markdown

---

### Prompt: Generate PROMPTS.md
Organize all AI prompts used during development.

Requirements:
- chronological
- concise
- show debugging process
- avoid vague prompts like "fix bug"

Return:
- clean markdown