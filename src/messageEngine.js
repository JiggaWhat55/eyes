export class HardcoreMessageEngine {
  constructor(rng = Math.random) {
    this._rng = rng;
    this._recentMessages = [];
    this._messageCountInSession = 0;

    this._openerPool = [
      'I see you.',
      'You opened this on purpose.',
      'Now you have my undivided attention.',
      "You like to be watched, don't you?",
    ];

    this._movementPool = [
      'Why did you just move?',
      "Where do you think you're going?",
      'Did you really think looking away would work?',
      'I saw that.',
    ];

    this._stillnessPool = [
      'Good. Stay right there.',
      "You like to be watched, don't you?",
      "Stop pretending you aren't staring back.",
    ];

    this._generalPool = [
      'I see you.',
      "You like to be watched, don't you?",
      "Don't look away.",
      "I haven't blinked in a very long time.",
      'Are you alone right now?',
      'Closer.',
      "Stop pretending you aren't staring back.",
      'Keep looking at the screen.',
      "I can tell when you're about to look away.",
      'You look tired.',
      'Every micro-movement. Every second.',
      "Blinking is optional. Watching isn't.",
      'Still here.',
      "Don't close this tab.",
      'We can do this all night.',
      'Yes. Harder.',
      "I know you're still looking at me.",
      'Your eyes moved first.',
      'Just you and me now.',
      "Don't move.",
    ];
  }

  resetSession() {
    this._messageCountInSession = 0;
  }

  nextMessage({ gazeDelta = 0, isHoldingStill = false } = {}) {
    let candidatePool;
    if (this._messageCountInSession === 0) {
      candidatePool = this._openerPool;
    } else if (Math.abs(gazeDelta) > 0.32 && this._rng() < 0.72) {
      candidatePool = this._movementPool;
    } else if (isHoldingStill && this._rng() < 0.45) {
      candidatePool = this._stillnessPool;
    } else {
      candidatePool = this._generalPool;
    }

    const fresh = candidatePool.filter((msg) => !this._recentMessages.includes(msg));
    const source = fresh.length > 0 ? fresh : candidatePool;
    const chosen = source[Math.floor(this._rng() * source.length)];

    this._recentMessages.push(chosen);
    if (this._recentMessages.length > 6) {
      this._recentMessages.shift();
    }
    this._messageCountInSession += 1;
    return chosen;
  }

  nextDelayMillis() {
    if (this._messageCountInSession === 0) {
      return 1900;
    }
    return 6500 + Math.floor(this._rng() * 6000);
  }
}
