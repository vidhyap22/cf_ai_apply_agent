# cf_ai_apply_agent

An AI-powered job application assistant built on Cloudflare Agents.

Users can:

- store career memory (projects, skills, experiences)
- track job applications
- generate tailored resume bullets
- generate cover letters
- save generated application artifacts

---

## Architecture

### LLM

- Llama 3.3 (Workers AI) → intent classification + structured extraction
- Kimi K2 → resume/cover letter generation

### Workflow / Coordination

- Cloudflare Agents
- Durable Objects
- deterministic backend orchestration for CRUD workflows

### User Input

- Cloudflare Pages frontend
- chat interface
- image upload support

### Memory / State

Persistent SQL storage inside Durable Objects:

- profile_items
- applications
- artifacts

---

## Why I built this

I frequently apply to internships and wanted a system that remembers my experience and automatically tailors resumes and cover letters for roles.

---

## Features

### Save profile memory

Store:

- projects
- experience
- research
- coursework
- skills

### Track applications

Store:

- company
- role
- job description
- application status

### Generate materials

- resume bullets
- cover letters
- application artifacts

---

## Tech Stack

- Cloudflare Agents
- Cloudflare Workers AI
- Durable Objects
- Cloudflare Pages
- TypeScript
- React
- AI SDK
- SQL storage

---

## Local Setup

```bash
npm install
npm run dev
```
