import * as TaskManager from "expo-task-manager";
import { CHAT_PUSH_TASK, handleChatTask } from "@/src/lib/chat-push";

/**
 * Imported first by `index.ts` (the app entry) so the task exists in every JS runtime that
 * expo-notifications starts for a data-only push or a notification button press, including the
 * headless one used while the app is closed. Keep this file free of UI imports.
 */
try {
  if (!TaskManager.isTaskDefined(CHAT_PUSH_TASK)) {
    TaskManager.defineTask<unknown>(CHAT_PUSH_TASK, async ({ data, error }) => {
      if (error) return;
      await handleChatTask(data);
    });
  }
} catch {
  // Without the task the phone simply never reports `rich_chat` and keeps the classic pushes.
}
