type Cue = 'single' | 'four' | 'six' | 'wicket' | 'win' | 'loss' | 'groan';
const files = {
  crowd: '/audio/Festival_concert_people_crowd.ogg',
  applause: '/audio/Applause_i.ogg',
  shout: '/audio/Goal_Shout.ogg'
};

/** Audio is unlocked by the sound button. All recordings are served locally. */
export class CrowdAudio {
  private context: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private active: AudioScheduledSourceNode[] = [];
  private enabled = false;

  async enable(on: boolean) {
    this.enabled = on;
    if (!on) { this.stop(); return; }
    this.context ??= new AudioContext();
    await this.context.resume();
    await Promise.all(Object.entries(files).map(async ([key, url]) => {
      if (this.buffers.has(key)) return;
      const response = await fetch(url);
      if (!response.ok) throw new Error('Crowd audio could not be loaded');
      const buffer = await this.context!.decodeAudioData(await response.arrayBuffer());
      this.buffers.set(key, buffer);
    }));
  }

  stop() {
    for (const source of this.active) { try { source.stop(); } catch { /* already ended */ } }
    this.active = [];
  }

  play(cue: Cue) {
    const ctx = this.context;
    if (!this.enabled || !ctx || ctx.state !== 'running') return;
    this.stop();
    if (cue === 'loss') { this.lossMusic(ctx); return; }
    const duration = cue === 'six' || cue === 'win' ? 3.8 : cue === 'four' ? 2.4 : 1.25;
    const groan = cue === 'wicket' || cue === 'groan';
    this.layer(ctx, 'crowd', duration, groan ? .20 : .32, groan ? .78 : 1);
    if (!groan) this.layer(ctx, cue === 'single' ? 'applause' : 'shout', duration, cue === 'six' || cue === 'win' ? .65 : .36, 1);
    else this.lament(ctx, .24);
  }

  private layer(ctx: AudioContext, key: string, duration: number, volume: number, speed: number) {
    const buffer = this.buffers.get(key);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    source.buffer = buffer;
    source.playbackRate.value = speed;
    filter.type = 'lowpass';
    filter.frequency.value = speed < 1 ? 750 : 6500;
    const now = ctx.currentTime;
    const length = Math.min(duration, buffer.duration / speed);
    const offset = Math.max(0, Math.min(buffer.duration - length * speed, key === 'shout' ? 0 : 3));
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(volume, now + .12);
    gain.gain.setValueAtTime(volume, now + Math.max(.13, length * .55));
    gain.gain.linearRampToValueAtTime(0, now + length);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(now, offset, length * speed);
    this.active.push(source);
  }

  // An original, quiet descending phrase for a loss or a subdued wicket cue.
  private lament(ctx: AudioContext, level = .10) {
    const now = ctx.currentTime;
    [293.66, 261.63, 220, 196].forEach((frequency, i) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + i * .23;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + .08);
      gain.gain.exponentialRampToValueAtTime(.001, start + .65);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(start);
      oscillator.stop(start + .66);
    });
  }

  private lossMusic(ctx: AudioContext) {
    const now=ctx.currentTime;
    const phrase=[[293.66,440],[261.63,392],[220,329.63],[196,293.66],[220,329.63]];
    phrase.forEach((chord,i)=>chord.forEach(frequency=>{
      const start=now+i*.72;
      const oscillator=ctx.createOscillator();
      const gain=ctx.createGain();
      oscillator.type='sine';
      oscillator.frequency.value=frequency;
      gain.gain.setValueAtTime(0,start);
      gain.gain.linearRampToValueAtTime(.045,start+.22);
      gain.gain.exponentialRampToValueAtTime(.0001,start+1.1);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(start);
      oscillator.stop(start+1.12);
      this.active.push(oscillator);
    }));
  }
}
