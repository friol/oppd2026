// Apple Sound Chip (ASC, version $00) of the Macintosh II, at $F14000 (as MAME's asc.cpp).
//   $000-$3FF FIFO A, $400-$7FF FIFO B (FIFO mode: every write queues a sample; in
//             wavetable mode the same 2 KB hold four 512-byte waves)
//   $800 version, $801 mode (0 off, 1 FIFO, 2 wavetable), $802 control (bit 1 stereo),
//   $803 FIFO control (bit 7 clears the FIFOs), $804 FIFO status (read clears, writable; bit 0 FIFO A
//   half empty, bit 1 FIFO A full, bits 2/3 the same for B: the Sound Manager fills a FIFO
//   until it reads "full", then waits for the half-empty interrupt), $805 wavetable control,
//   $806 volume (bits 7-5), $807 sample rate (0 = 22257 Hz), $810+8v phase, $814+8v increment.
// Samples are unsigned 8 bits; the chip plays 370 per frame here (22.25 kHz) and raises its
// interrupt (VIA 2 CB1 on the Mac II) when a FIFO falls to half full.
'use strict';

const ASC = (() => {
  function create(hooks) {
    // hooks: irq() — a FIFO became half empty or empty
    const mem = new Uint8Array(0x800);
    const regs = new Uint8Array(0x40);
    const fifo = [{ rd: 0, wr: 0, n: 0 }, { rd: 0, wr: 0, n: 0 }];
    const phase = new Uint32Array(4), incr = new Uint32Array(4);

    function clearFifos() { for (const f of fifo) f.rd = f.wr = f.n = 0; }

    function read(a) {
      a &= 0xfff;
      if (a < 0x800) return mem[a];
      const r = a - 0x800;
      if (r === 0) return 0x00;                                // version: original ASC
      if (r === 4) { const v = regs[4]; regs[4] = 0; return v; }
      if (r >= 0x10 && r < 0x30) {
        const v = (r - 0x10) >> 3, w = (r & 4) ? incr[v] : phase[v], k = r & 3;
        return (w >>> (24 - 8 * k)) & 0xff;
      }
      return r < 0x40 ? regs[r] : 0;
    }

    function write(a, v) {
      a &= 0xfff;
      if (a < 0x800) {
        if (regs[1] === 1) {                                   // FIFO mode: queue the sample
          const n = a >> 10, f = fifo[n];
          if (f.n < 0x400) { mem[n * 0x400 + f.wr] = v; f.wr = (f.wr + 1) & 0x3ff; f.n++; }
          if (f.n > 0x200) regs[4] &= n ? ~0x04 : ~0x01;
          if (f.n >= 0x400) regs[4] |= n ? 0x08 : 0x02;                 // full
        } else mem[a] = v;
        return;
      }
      const r = a - 0x800;
      if (r >= 0x40) return;
      if (r >= 0x10 && r < 0x30) {
        const vo = (r - 0x10) >> 3, k = r & 3, sh = 24 - 8 * k;
        const arr = (r & 4) ? incr : phase;
        arr[vo] = ((arr[vo] & ~(0xff << sh)) | (v << sh)) >>> 0;
        return;
      }
      if (r === 3 && (v & 0x80)) clearFifos();
      if (r === 1 && v !== regs[1]) clearFifos();
      // $804 is writable too: code that hooks the sound interrupt (Prince of Persia) reads the
      // status, which clears it, and writes it back for the Sound Manager's handler; if the
      // write were lost that handler would see nothing to do and the sound would stop.
      // The interrupt line follows the status bits, so a non-zero write raises it again.
      if (r === 4) { regs[4] = v; if (v & 0x0f) hooks.irq(); return; }
      if (r !== 0) regs[r] = v;
    }

    // One output sample (-1..1).
    function sample() {
      const mode = regs[1];
      let s = 0;
      if (mode === 1) {
        let a = 0, b = 0;
        const fa = fifo[0], fb = fifo[1];
        if (fa.n) { a = mem[fa.rd] - 128; fa.rd = (fa.rd + 1) & 0x3ff; fa.n--; check(0, fa); }
        if (fb.n) { b = mem[0x400 + fb.rd] - 128; fb.rd = (fb.rd + 1) & 0x3ff; fb.n--; check(1, fb); }
        s = (regs[2] & 2) ? (a + b) / 2 : a;
      } else if (mode === 2) {
        for (let v = 0; v < 4; v++) {
          phase[v] = (phase[v] + incr[v]) >>> 0;
          s += mem[v * 0x200 + ((phase[v] >>> 15) & 0x1ff)] - 128;
        }
        s /= 4;
      }
      const vol = regs[6] >> 5;
      return s / 128 * (vol / 7);
    }

    function check(n, f) {
      if (f.n === 0x1ff) { regs[4] |= n ? 4 : 1; hooks.irq(); }        // half empty
    }

    return {
      read, write, sample,
      reset() { mem.fill(0); regs.fill(0); clearFifos(); phase.fill(0); incr.fill(0); }
    };
  }

  return { create };
})();

if (typeof module !== 'undefined') module.exports = ASC;
