import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { useEffect } from "react";
import { Vibration } from "react-native";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const RING = require("../../assets/sounds/campusos_call.mp3");

/**
 * Plays the call ringtone on a loop until `active` turns false, which is
 * when the call is answered, declined or ends. Incoming calls also vibrate;
 * the caller hears the same tone more softly while waiting.
 */
export function useRing(active: boolean, mode: "incoming" | "outgoing") {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let player: AudioPlayer | null = null;

    void (async () => {
      try {
        await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
        if (cancelled) return;
        player = createAudioPlayer(RING);
        player.loop = true;
        player.volume = mode === "incoming" ? 1 : 0.45;
        player.play();
      } catch {
        // No sound is better than a crash; the call still works.
      }
    })();
    if (mode === "incoming") Vibration.vibrate([0, 700, 600], true);

    return () => {
      cancelled = true;
      Vibration.cancel();
      try {
        player?.pause();
        player?.remove();
      } catch {
        // already released
      }
    };
  }, [active, mode]);
}
