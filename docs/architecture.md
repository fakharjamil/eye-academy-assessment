# Architecture

Three parts:
- **The browser** runs the viva: microphone, speaker, turn indicator, finding cards and transcript.
- **Our server** is a set of TanStack Start server functions. They hold the OpenAI key and check sign-in.
- **Outside services:** OpenAI for voice and text, and Firebase for sign-in and storage.

The case file and the reference note are read from `data/`.

## System

```mermaid
flowchart LR
  subgraph Browser
    UI[Viva page<br/>turn indicator, cards, transcript]
    S[use-viva-session<br/>WebRTC + events<br/>no case data]
    REC[attempt recorder]
  end
  subgraph Server[TanStack Start server functions]
    T[mintVoiceToken]
    C[revealFinding / revealHistory<br/>chooseFollowUp]
    R[makeRevisionPoint]
    V[verifyIdToken<br/>jose]
  end
  subgraph Data[Repo data]
    CASE[case-ea-viva-001.json]
    IDX[note-index.json<br/>10 pages, 45 chunks]
  end
  subgraph Outside
    OAI[OpenAI Realtime<br/>gpt-realtime-2.1]
    TXT[gpt-4.1 +<br/>text-embedding-3-small]
    AUTH[Firebase Auth]
    FS[(Firestore<br/>users/uid/attempts)]
  end
  UI --> S
  S -- "ID token" --> T --> V
  T -- "session config, no values" --> OAI
  T -- "60-s key" --> S
  S <-- "audio + events" --> OAI
  S -- "ID token + finding id" --> C --> V
  C --> CASE
  C -- "one finding" --> S
  UI -- "sign in" --> AUTH
  REC -- "save every turn" --> FS
  UI -- "after the viva" --> R --> V
  R --> IDX
  R --> TXT
```

## One finding turn

```mermaid
sequenceDiagram
  participant T as Trainee
  participant B as Browser
  participant S as Our server
  participant O as OpenAI Realtime
  T->>O: "What's the right eye pressure?" (audio)
  O-->>B: input_audio_buffer.speech_stopped  (timer starts)
  O-->>B: function call get_finding("iop_right")
  B->>S: revealFinding("iop_right") + ID token
  S-->>B: "Right eye, Intraocular pressure: 58 mmHg." + card data
  B->>O: function result (the exact sentence)
  B->>O: response.create (sent once the previous response is done)
  O-->>B: output_audio_buffer.started  (timer stops)
  O->>T: reads the sentence
  B->>B: save the attempt
```

1. The trainee speaks. OpenAI decides when they have finished a thought (semantic voice detection), and the latency timer starts.
2. The voice model calls `get_finding` with one id from a fixed list, or `not_in_case`.
3. The browser asks our server (`revealFinding`, with the trainee's ID token). The server runs `getFinding` (`src/case/findings.ts`), the only place where a value, eye and unit become text, and returns just that finding. The card is drawn from it. The browser never holds the case file.
4. The browser sends the exact sentence back and asks for a reply. Requests are queued, because OpenAI allows only one response at a time.
5. The examiner reads the sentence aloud. The timer stops when its audio starts playing.

If a finding is unavailable, step 3 returns "not available" with the reason from the case. The
`available` flag decides this, never `value`.

## Follow-up and end

1. After the diagnosis and management, the model calls `ask_follow_up`. The app allows exactly one; the **server** (`chooseFollowUp`) reads the examiner's key points, picks the question from what the trainee said, and returns only that question.
2. After the answer, the model calls `end_viva`. The app refuses it until the follow-up has been asked.
3. The session ends once the examiner has finished speaking.

The rules are in `src/voice/follow-up.ts`.

## After the viva: revision point

1. **Gap:** `gpt-4.1` compares the trainee's words with the examiner's key points, and writes a search query for the biggest gap.
2. **Search:** hybrid search over page-bound chunks. Each chunk is scored half on keywords (BM25) and half on meaning (embeddings), and the top 4 are kept.
3. **Point:** `gpt-4.1` writes one point that quotes one passage word for word, and names its page.
4. **Check:** code accepts the point only if the quote is on the cited page and that page was retrieved. Otherwise the trainee sees "No support found in the note".
5. The point is shown on Viva complete and saved to the attempt.

The note is prepared once with `pnpm prep:note`. Each page is read, its printed page number is
checked, and the page is chunked and embedded.

## Data

Each attempt is one Firestore document at `users/{uid}/attempts/{attemptId}`:

| Field | Contents |
|---|---|
| `caseId`, `status` | `EA-VIVA-001`; `in_progress`, `completed` or `interrupted` |
| `turns` | `{ role, text, at }` for the examiner and the trainee |
| `revealed` | Each finding result exactly as shown on its card |
| `followUps` | The follow-up question that was asked |
| `latency` | `{ ms, kind, finding }` for each turn |
| `revision` | The cited point, or "No support found", plus the retrieved pages |
| `createdAt`, `updatedAt` | Server timestamps |

It is created when the viva starts and saved after every change, so a refresh loses at most the turn
in progress.

## Security

- **Hidden case content is server-only** (findings, history, examiner notes). The browser gets one piece per lookup; the voice instructions hold no case content because OpenAI echoes them to the browser. `pnpm check:bundle` fails the build check if any case text reaches the browser.
- The OpenAI key stays on the server (`.dev.vars` locally, `wrangler secret` in production). The browser gets a 60-second key, and only after the server has verified its Firebase ID token with `jose`.
- Case lookups, the follow-up and the revision point only work during a viva the server has seen start (45-minute window). Paid calls are rate-limited per user per hour (Cloudflare KV); the voice key lasts 60 seconds; transcripts are size-capped and treated as untrusted in every prompt.
- `firestore.rules` lets only the owner read or write `users/{uid}/attempts/*`, only with the app's fields and sizes, and denies everything else. Seven rules tests run on the emulator.
- The attempt link contains the owner's id. Another user who opens it gets "Permission denied" from Firestore itself.
