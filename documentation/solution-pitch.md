# Samvaad

**Practice the moment before you speak.**

Developed for **Gnani AI's The Great Indian AI Internship Challenge**.

## The need

Students can prepare an answer and still struggle with the next question. Interviews, vivas, debates, group discussions and presentations demand clear reasoning, relevant examples and recovery under challenge. A consistent practice partner and specific feedback can make deliberate rehearsal more accessible.

## The solution

Samvaad turns speaking preparation into a repeatable loop: **speak, respond, reflect and practise again.** The backend platform supports all five English formats (1-on-1 Interview with Job Resume/General tracks, 1-on-1 Viva with PDF study material, 1-on-1 Debate with researched topic briefs, 3-peer Group Discussion with a light moderator and silent reviewer, and Presentation with protected delivery + Q&A phase), curated and custom topics, `2..15` minute durations (`3`/`5` minute presets), and Gentle, Standard or Intense pressure. Participants are disclosed as AI.

## Feedback students can use

After a successfully completed, verified conversation, students receive mode-specific calibrated feedback (using `notApplicable` exclusion so unreached dimensions do not artificially depress scores) with reasons, supporting quotes where available, strongest and weakest moments, optional `argumentPolishes` and silent reviewer `observerNotes`, and three practice actions. The application checks quotes against the transcript and calculates the overall score server-side. History supports review and comparison of compatible attempts. Feedback evaluates recognized words, not pronunciation, emotion or vocal confidence; it remains AI coaching, not an exam or hiring verdict.

## Built today

The student journey includes accounts, setup, a microphone check, voice controls, processing, reports and repeat practice. Gnani Prisma recognizes speech; Gnani Timbre voices the AI participants. Groq-hosted GPT-OSS 120B is the selected reasoning model for replies and scoring. Supabase provides authentication and PostgreSQL; Next.js serves the interface. Samvaad stores transcripts and feedback without storing raw audio.

## Next steps toward the vision

The vision is a credible, supportive but demanding rehearsal partner. The next priorities are dependable session completion; role and experience briefs for interviews; trusted subject material for vivas; audience and objective briefs for presentations; and clearer debate phases and fairer group turn-taking. Repeat sessions could actively target earlier practice actions. Real-student trials must establish whether the exercises feel relevant and the feedback helps students make useful changes. These are development directions, not delivered capabilities or proven outcomes.

## Current stage

Complete synthetic voice-to-report rounds have been demonstrated, but intermittent voice-upload failures remain unresolved. Consistent live completion, final-word accuracy, physical devices, provider privacy terms, operating cost and student acceptance still need verification. The intended benefit is confidence through better preparation and repetition; improvement is not yet proven or guaranteed.
