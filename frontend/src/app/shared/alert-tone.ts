/** A short beep for something that needs staff now. Browsers may block it until the page has been touched, so always show the alert as well. */
export function playAlertTone(): void {
  try {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = 880;
    gain.gain.value = 0.04;
    tone.connect(gain); gain.connect(audio.destination);
    tone.onended = () => void audio.close();
    tone.start(); tone.stop(audio.currentTime + 0.18);
  } catch { /* The visual alert still shows when sound is blocked. */ }
}
