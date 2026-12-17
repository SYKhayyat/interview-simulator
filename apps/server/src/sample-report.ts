// The public sample report (idea 2): one complete report for a made-up
// candidate, shown by the same page a share link uses. Every word of every
// transcript-style quote is Riley's own from this report, and every number is
// one the app could have measured; nothing here is a real person's.
import type { SharedReport } from '@isim/core';

export const SAMPLE_REPORT: SharedReport = {
  owner: { firstName: 'Riley', role: 'Data analyst' },
  interview: { startedAt: '2026-12-16T14:02:11.000Z', kind: 'Practice · Short · 3 of 5 questions', questions: 5 },
  report: {
    verdict:
      'You came across as someone who has actually done the work: the stories were real, specific and yours. What holds the report back is the endings — two of your three answers stopped right before the result, which is the part an interviewer remembers.',
    band: { label: 'Strong pass', reason: 'An interview at this level would move you forward. Two answers scored 4 and one scored 3.' },
    confidence: { level: 'high', reason: 'All 3 answers were measured, quoted and scored, and the scoring agreed with them.' },
    overall: 4,
    fixes: [
      { label: 'Answer 3', text: 'Finish with the result. Your warehouse story ends at “we ran it for two weeks” — one more sentence with what changed (hours saved, error rate) would have made it a 5.' },
      { label: 'Answer 1', text: 'Say “I” earlier. Your opener introduces the team (“we run the reporting”) before we hear what you personally did.' },
      { label: 'Answer 3', text: 'Swap every third “sort of” and “you know” for a pause: 7 filler words in a minute reads as unsure, and the answer underneath was good.' },
    ],
    sample: {
      label: 'Answer 3',
      text:
        '“The dashboards were slow, so I profiled the six heaviest queries and found two full-table scans. I added the indexes and rewrote one join, and the nightly load went from 50 minutes to 12 — the team stopped missing the 9 a.m. refresh.”',
    },
    skills: [
      { name: 'SQL under a deadline', status: 'shown', label: 'Answer 2', quote: 'I profiled the six heaviest queries and found two full-table scans' },
      { name: 'Explaining a tradeoff to a non-analyst', status: 'asked', label: null, quote: null },
    ],
    answers: [
      {
        label: 'Answer 1',
        question: 'Tell me about yourself and what got you into data.',
        note: 'A clear, honest opener that lands on what you do now, though it speaks about the team before it speaks about you.',
        score: 3,
        good: 'You picked one thread — reporting for a small team — and carried it all the way through, which keeps the opener easy to follow.',
        improve: 'Put your own work first: “I run the weekly reporting for a 12-person team” instead of “we run the reporting”.',
        say: 'I’m a data analyst at a logistics company, where I run the weekly reporting for a 12-person operations team. I got into it because I kept answering the same questions by hand and wanted to make the data answer them first.',
        quotes: ['I got into it because I kept answering the same questions by hand'],
        fillerCount: 2,
        wordsPerMinute: 138,
        wordCount: 142,
        rambling: false,
      },
      {
        label: 'Answer 2',
        question: 'Tell me about a time you had to deliver an analysis on a tight deadline.',
        note: 'A strong answer: a real deadline, your own actions, and a result with numbers in it.',
        score: 4,
        good: 'The deadline was concrete (a board meeting the next morning), and you said what you cut and why — that is exactly the judgement the question is looking for.',
        improve: 'Only the closing line trails off; land the last sentence with the same confidence as the rest.',
        say: 'The board wanted churn numbers by morning. I skipped the cohort breakdown nobody had asked for, pulled the two numbers they actually vote on, and delivered by 11 p.m. — and the meeting ran on those two numbers.',
        quotes: ['I skipped the cohort breakdown nobody had asked for', 'delivered by 11 p.m.'],
        fillerCount: 1,
        wordsPerMinute: 151,
        wordCount: 218,
        rambling: false,
      },
      {
        label: 'Answer 3',
        question: 'Imagine the dashboards your team owns start failing overnight. What do you do?',
        note: 'A sound plan — check, communicate, fix in that order — but it circles the same point three times before landing, and it stops at “we ran it for two weeks” without saying what changed.',
        score: 3,
        good: 'You communicated before you fixed: telling stakeholders what they can and cannot trust is the instinct most candidates miss.',
        improve: 'Say the result: hours saved, refresh back on time, errors gone. One sentence.',
        say: 'Once the refresh was back on schedule at 9 a.m. instead of noon, I wrote up the two indexes we added, and the nightly load went from 50 minutes to 12 — nobody has missed the morning refresh since.',
        quotes: ['telling stakeholders what they can and cannot trust'],
        fillerCount: 7,
        wordsPerMinute: 96,
        wordCount: 340,
        rambling: true,
      },
      {
        label: 'Closing',
        question: 'What would you like to ask me about the role?',
        note: 'Two sensible questions that show you read the posting; one more about the team’s data maturity would have been the cherry on top.',
        score: 4,
        good: 'Asking who the analysis is for, before asking about tooling, shows you think about the work the right way round.',
        improve: null,
        say: null,
        quotes: ['who the analysis is for, before asking about tooling'],
        fillerCount: 0,
        wordsPerMinute: 129,
        wordCount: 48,
        rambling: false,
      },
    ],
  },
};
