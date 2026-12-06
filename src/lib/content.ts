/** Presentation copy; scoring rules and topic definitions stay in the domain. */
export const content = {
  tagline: "High-stakes speaking practice, out loud.",
  steps: [
    {
      title: "Choose your ground.",
      detail:
        "Pick from curated topics or research your own, optionally attach a Resume or Viva PDF, choose Gentle, Standard or Intense pressure, and set any round length from 2 to 15 minutes.",
    },
    {
      title: "Make your case.",
      detail:
        "Join an AI moderator, three distinct peers, and a silent reviewer in group discussion—or practice 1-on-1 in Interview, Viva, Debate, and Presentation Q&A.",
    },
    {
      title: "Find your next move.",
      detail:
        "Review your transcript across mode-specific rubric dimensions, silent reviewer notes, rewritten phrasings, and three concrete practice actions.",
    },
  ],
  questions: [
    {
      question: "How much time do I need?",
      answer:
        "Choose a preset 3- or 5-minute sprint, or set any duration from 2 to 15 minutes. Allow a little extra time to check your microphone and reflect on your feedback.",
    },
    {
      question: "Who will I be speaking with?",
      answer:
        "Group discussion includes a light AI moderator and three distinct AI peers observed silently for post-round review. Interview, Viva, and Debate are 1-on-1, and Presentation protects two-thirds of the clock before audience Q&A.",
    },
    {
      question: "Do I need to be a confident speaker?",
      answer:
        "You do not need a polished answer to begin. The Gentle setting gives you a lower-pressure starting point. Each round is practice, not a hiring or academic assessment.",
    },
    {
      question: "What will the feedback measure?",
      answer:
        "The scorecard uses the completed transcript to assess mode-specific rubric criteria (marking untested dimensions as N/A rather than penalizing you). Each score needs a reason; quotes come from your words.",
    },
    {
      question: "Will my voice be recorded?",
      answer:
        "Samvaad does not store or replay raw audio. The voice provider processes microphone audio to run the conversation; Samvaad keeps the completed transcript and feedback. Read the privacy page for details.",
    },
  ],
  auth: {
    linkError:
      "This email link has expired or could not be verified. Try signing in, or request a password reset below.",
    networkError:
      "We couldn’t reach the service. Check your connection and try again.",
    responseError: "We couldn’t complete that request. Please try again.",
  },
} as const;
