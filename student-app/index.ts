// App entry. The chat push task must be defined before anything else runs, because
// expo-notifications also starts this bundle in the background (data-only chat pushes and
// notification buttons while the app is closed) and looks the task up by name.
import "./src/lib/chat-push-task";
import "expo-router/entry";
