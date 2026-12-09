export function Help() {
  return (
    <div class="card prose">
      <h1>How it works</h1>
      <ol>
        <li><strong>Set up.</strong> Optionally type the role you're preparing for, pick Short (3 questions) or Standard (5), and test your microphone.</li>
        <li><strong>Interview.</strong> The interviewer reads each question aloud. Answer out loud and take your time: a pause never ends your turn. Press <em>Done answering</em> when you finish. Each answer can run up to 3 minutes, and you get a warning at 2:30.</li>
        <li><strong>Follow-ups.</strong> After each answer the interviewer asks one or two follow-ups about something you actually said.</li>
        <li><strong>Report.</strong> When the interview ends you get the top 3 things to fix, a note on each answer with a quote from what you said, and four measures.</li>
      </ol>

      <h2>The four measures</h2>
      <table class="table">
        <thead><tr><th>Measure</th><th>What it is</th><th>Flagged when</th></tr></thead>
        <tbody>
          <tr><td>Filler words</td><td>“um”, “uh”, “like” (as filler), “you know”, “I mean”, “sort of”, “kind of”, “basically”</td><td>More than 5 per minute</td></tr>
          <tr><td>Answer length</td><td>Your first word to Done answering</td><td>Under 30 s or over 2 min</td></tr>
          <tr><td>Rambling</td><td>Repeating a point or never reaching a result</td><td>The reviewer finds it and quotes where</td></tr>
          <tr><td>Time to start</td><td>End of the question to your first word</td><td>Over 10 s</td></tr>
        </tbody>
      </table>

      <h2>Tips</h2>
      <ul>
        <li>Use the STAR shape: Situation, Task, Action, Result. End on the result.</li>
        <li>Name specifics (numbers, names, tools). The follow-ups will dig into them.</li>
        <li>A quiet room and a headset give the best transcript.</li>
      </ul>

      <h2>Your data</h2>
      <p>Your voice and transcripts are saved so you can review them in History, and so the product team and instructor can improve the product. Removing an interview hides it from your History; the team keeps its copy. Recordings go only to the AI services that transcribe and review them.</p>

      <h2>Browsers</h2>
      <p>Works in current Chrome, Edge, Safari and Firefox on laptops and phones. The live transcript preview needs Chrome, Edge or Safari on a laptop; without it your answer is still recorded and transcribed.</p>
      <p class="muted small">You can start 3 interviews a day. An interview that fails because of our AI services doesn't count.</p>
    </div>
  );
}
