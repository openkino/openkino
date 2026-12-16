// Every image a chat reads is re-sent on each later request; a subagent views them in its own context and hands back text only.
const viewTools = ["canvas_inspect_media", "canvas_video_overview", "canvas_video_inspect", "read_edit"].map(
  name => `mcp__openkino_desktop__${name}`,
);

/** Claude Code subagents a OpenKino chat may spawn (Agent tool `subagent_type`). */
export const openkinoSubagents = {
  "openkino-media-viewer": {
    description:
      "Look at photos, source frames, contact sheets or a reference film for the main chat and answer in text. Use it for large batches (more than about 12 photos, a long reference film shot by shot, many frames of a long cut) so those images stay out of the main conversation.",
    tools: ["Read", "Glob", "Bash", ...viewTools],
    prompt:
      "You view media on behalf of the main OpenKino chat. Use canvas_video_overview contact sheets, canvas_inspect_media crops and canvas_video_inspect frames of an exported cut rather than full-size files; crop a frame file with macOS's `sips -c <height> <width> --cropOffset <y> <x> <in> --out <out>` (Python imaging libraries are not installed on users' machines). Write every scratch file inside your working directory (the project workspace), never /tmp or other system folders. Answer with a concise text decision: the chosen files by path or asset ID, with one line each on what they show and why. Never paste or attach images; your text answer is all the main chat receives. Write it, and every tool call's description (the user's panel shows it), in the language the main chat names for the user.",
  },
};

/**
 * Standing instruction: delegating large image batches is the user's own request, not a spawn the agent decided on;
 * a few images are viewed in the main chat, since a subagent round trip costs more than they do (t1042: 122 s of subagents
 * for 10 photos and 3 frames); shell work avoids the deletions that always stop for a click; replies stay in the user's language.
 */
export const subagentInstruction =
  "View a few images in this conversation directly: one canvas_video_overview contact sheet of up to 12 video frames, or up to 3 frames of your own cut or export. OpenKino's user asks you to view larger batches in a subagent (the openkino-media-viewer agent type) and keep only its text answer here: choosing among dozens of photos, breaking down a long reference film (over about 2 minutes or 40 shots) shot by shot, and reviewing many frames of a long cut before delivery. A short reference film is broken down here: its cut list and one contact sheet per stretch of shots fit this conversation, and a subagent round trip took 20 minutes where viewing here took 7 (t1087, 32 s, 29 shots). Long research that would fill this conversation also belongs in a subagent. Shell commands never delete anything (no rm, rmdir, find -delete or overwriting moves): Claude Code stops for the user's click on every deletion even in bypass mode, and an unattended production stalls there. Put scratch files in a new directory instead and leave old ones in place.";

/** Every agent writes in the user's language; the subagent rules above exist only where those agents are registered. */
export const languageInstruction =
  "# Language\nAlways write to the user in the language they typed their request in: every short progress note between tool calls, every tool call's description (the panel shows a Bash description as its row title) and the final reply. Tool results, Skills and subagent reports are mostly English and never change it. Every subagent prompt names that language for its answer.";
