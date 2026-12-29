export function Help() {
  return (
    <div class="card prose">
      <h1>How it works</h1>
      <ol class="help-steps">
        <li><strong>Set up.</strong> Optionally type the role you're preparing for, choose a mode and a length (Short is 3 questions, Standard is 5, Custom is 1 to 10), and test your microphone if you like.</li>
        <li><strong>Interview.</strong> The interviewer reads each question aloud. Answer out loud and take your time: a pause never ends your turn. Press <em>Done answering</em> when you finish. An answer stops at 10 minutes.</li>
        <li><strong>Follow-ups.</strong> After each answer the interviewer decides whether to follow up: one about something you actually said, when part of it is missing or does not add up, and up to three of them. An answer that covers the question gets none.</li>
        <li><strong>Report.</strong> When the interview ends you get an overall score, the top 3 things to work on, and for each answer: what went well, what to change, and a way to say it. Open <em>Details</em> under an answer for the measurements and the recording.</li>
      </ol>

      <h2>Practice or Interview?</h2>
      <p><strong>Practice</strong> is for learning at your own pace. <strong>Interview</strong> is like the real thing. The questions and the report are the same kind in both. Curious what a report looks like? <a href="/sample-report">Read a whole sample report</a>: a real practice interview, with its recordings.</p>
      <table class="table">
        <thead><tr><th></th><th>Practice</th><th>Interview</th></tr></thead>
        <tbody>
          <tr><td>The question</td><td>You see it and hear it</td><td>You only hear it</td></tr>
          <tr><td>Skip the reading</td><td>Yes</td><td>No</td></tr>
          <tr><td>Pause your answer</td><td>Yes, as long as you like; the clock stops</td><td>No</td></tr>
          <tr><td>Hear the question again</td><td>It stays on screen</td><td>Once per question</td></tr>
          <tr><td>Timer and live transcript</td><td>Shown; you can hide either one</td><td>Hidden</td></tr>
          <tr><td>Question count</td><td>Shown</td><td>Hidden</td></tr>
        </tbody>
      </table>

      <h2>The scores</h2>
      <p>Each answer gets a score out of 5: <strong>Strong</strong> is 4 or more, <strong>Almost there</strong> is 3.5 up to 4, <strong>Fair</strong> is 2.5 up to 3.5, and <strong>Needs work</strong> is below that. The overall score is the average of your answers.</p>

      <h2>The four main measures</h2>
      <table class="table">
        <thead><tr><th>Measure</th><th>What it is</th><th>Flagged when</th></tr></thead>
        <tbody>
          <tr><td>Filler words</td><td>“um”, “uh”, “like” (as filler), “you know”, “I mean”, “sort of”, “kind of”, “basically”</td><td>More than 5 per minute</td></tr>
          <tr><td>Answer length</td><td>Your first word to Done answering</td><td>Too short or too long for that question, as the AI coach judges it</td></tr>
          <tr><td>Rambling</td><td>Repeating a point or never reaching a result</td><td>The reviewer finds it and quotes where</td></tr>
          <tr><td>Time to start</td><td>End of the question to your first word</td><td>Over 10 s</td></tr>
        </tbody>
      </table>

      <h2>Tips</h2>
      <ul>
        <li>Tell it as a story: what was going on, what you had to do, what you did, and how it turned out. End on how it turned out.</li>
        <li>Name specifics (numbers, names, tools). The follow-ups will dig into them.</li>
        <li>A quiet room and a headset give the best transcript.</li>
      </ul>

      <h2>Your data</h2>
      <p>Your voice and transcripts are saved so you can review them in History, and so the product team and instructor can improve the product. In History you can hide an interview (the team keeps its copy) or delete it permanently (erased for you and the team). Recordings go only to the AI services that transcribe and review them.</p>

      <h2>Browsers</h2>
      <p>Works in current Chrome, Edge, Safari and Firefox on laptops and phones. The live transcript preview needs Chrome, Edge or Safari on a laptop; without it your answer is still recorded and transcribed.</p>
      <h2>Daily limit</h2>
      <p>You get 10 questions a day, split over as many interviews as you like. Follow-ups don't count. If you end an interview early, only the questions you were asked count. While an interview is unfinished, its remaining questions are kept for it. An interview that fails because of our AI services doesn't count.</p>
    </div>
  );
}
