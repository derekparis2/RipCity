// Copy the repository template directly; no guide panel or AI request.
(() => {
  document.addEventListener('DOMContentLoaded', () => {
    const node = id => document.getElementById(id);
    const button = node('ai-prompt-format-copy');
    if (!button) return;
    const status = node('ai-prompt-format-status');
    let cached = '';
    let pending = null;
    async function load() {
      if (cached) return cached;
      if (!pending) pending = (async () => {
        const response = await fetch('/docs/AI_COACH_PROMPT_GUIDE.md?v=prompt-format-checklist-2');
        if (!response.ok) throw new Error('Format unavailable');
        const template = (await response.text()).match(/```text\s*\n([\s\S]*?)\n```/)?.[1]?.trim();
        if (!template || template.length > 20000) throw new Error('Invalid format');
        const singleWorkout = node('ai-workout-panel')?.dataset.aiMode !== 'program';
        cached = 'Format the training plan we have discussed using the template below. Preserve the agreed exercises, doses, progression, equipment, and constraints. Fill in the placeholders; if essential details are missing, ask me rather than inventing them. Return only the completed prescription, ready to paste into OneBetter.\n\n'
          + (singleWorkout ? 'For this request, return ONE workout. Omit the program-level weeks, training days, and schedule sections; use one complete workout section and the relevant rules.\n\n' : '') + template;
        return cached;
      })();
      try { return await pending; } catch (error) { pending = null; throw error; }
    }
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = 'Copying…';
      try {
        // Keep the clipboard call within the click gesture, including on Safari.
        if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
          const data = load().then(value => new Blob([value], { type: 'text/plain' }));
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]);
        } else {
          const value = await load();
          await navigator.clipboard.writeText(value);
        }
        status.textContent = 'Copied. Paste it into your AI chat.';
      } catch {
        status.textContent = 'Could not copy. Please try again.';
      } finally { button.disabled = false; }
    });
  });
})();
