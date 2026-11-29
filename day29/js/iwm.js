// IWM floppy controller and two Sony 800K drives (internal and external).
// The drive registers follow MAME's mac_floppy_device: the register number is
// CA0 | CA1 << 1 | CA2 << 2 | SEL << 3, where SEL is the head select line from VIA port A.
// Each track side is a ring of GCR bytes one revolution long (js/floppy.js). Reading the data
// register returns the next byte right away; writes overwrite the ring in place and are
// decoded back into sectors when the Mac leaves write mode.
'use strict';

const IWM = (() => {
  function makeDrive(index) {
    return {
      index, disk: null, track: 0, dir: 0, motorOn: false, pos: 0,
      written: new Set(), activity: 0
    };
  }

  function create(hooks) {
    // hooks: now() (CPU clock), headSel() (VIA PA5), ejected(drive), activity(drive, kind)
    const drives = [makeDrive(0), makeDrive(1)];
    let lines = 0;        // bit n = latch n: CA0, CA1, CA2, LSTRB, ENABLE, SELECT, Q6, Q7
    let mode = 0;
    let writing = false, lastWrite = 0;

    const cur = () => drives[(lines >> 5) & 1];
    const enabled = () => (lines & 0x10) !== 0;

    function regNum() { return (lines & 7) | (hooks.headSel() ? 8 : 0); }

    // Sense line of the selected drive register (MAME semantics; 1 = pulled up).
    function sense() {
      const d = cur();
      if (!enabled()) return 1;
      if (d.index === 1 && !d.present) return 1;       // no external drive: pull-up
      const has = !!d.disk;
      switch (regNum()) {
        case 0x0: return d.dir;
        case 0x1: return 1;                       // not stepping
        case 0x2: return d.motorOn ? 0 : 1;
        case 0x3: return 0;                       // disk change (not used by the Plus ROM)
        case 0x4: case 0xc: return 0;             // index (MFM only)
        case 0x5: return 0;                       // not a SuperDrive
        case 0x6: return 1;                       // double-sided drive
        case 0x7: return 0;                       // drive installed
        case 0x8: return has ? 0 : 1;             // 0 = disk in place
        case 0x9: return has && !d.disk.locked ? 1 : 0;   // 1 = not write protected
        case 0xa: return d.track !== 0 ? 1 : 0;
        case 0xb: {                               // tachometer: 120 edges per revolution
          if (!has || !d.motorOn) return 0;
          const rpm = [394, 429, 472, 525, 590][Math.min(4, d.track >> 4)];
          const period = 7833600 * 60 / rpm / 120;
          return Math.floor(hooks.now() / period) & 1;
        }
        case 0xd: return 1;
        case 0xe: return has && d.motorOn ? 0 : 1;   // 0 = ready
        case 0xf: return 1;
      }
      return 1;
    }

    // A rising edge on LSTRB runs the drive command picked by CA0, CA1, CA2 and SEL.
    function strobe() {
      const d = cur();
      if (!enabled() || (d.index === 1 && !d.present)) return;
      flush(d);
      switch (regNum()) {
        case 0x0: d.dir = 0; break;                                  // step towards higher tracks
        case 0x4: d.dir = 1; break;                                  // step towards track 0
        case 0x1:
          d.track = Math.max(0, Math.min(79, d.track + (d.dir ? -1 : 1)));
          break;
        case 0x2: d.motorOn = true; break;
        case 0x6: d.motorOn = false; break;
        case 0x7:                                                    // eject
          if (d.disk) { const disk = d.disk; d.disk = null; d.motorOn = false; hooks.ejected(d.index, disk); }
          break;
      }
    }

    // Decode the track rings written since the last flush back into sectors.
    function flush(d) {
      if (!d.written.size) return;
      if (d.disk) {
        for (const key of d.written) FLOPPY.commit(d.disk, key >> 1, key & 1);
        hooks.activity(d.index, 'write');
      }
      d.written.clear();
    }

    // The track under the head is a ring of GCR bytes; each read takes the next one.
    function readData() {
      const d = cur();
      if (!d.disk || !d.motorOn) return 0xff;
      const ring = FLOPPY.track(d.disk, d.track, hooks.headSel() ? 1 : 0);
      d.activity = hooks.now();
      if (d.pos >= ring.length) d.pos %= ring.length;
      const v = ring[d.pos];
      d.pos = (d.pos + 1) % ring.length;
      return v;
    }

    function writeData(v) {
      const d = cur();
      if (!d.disk || d.disk.locked) return;
      const side = hooks.headSel() ? 1 : 0;
      const ring = FLOPPY.track(d.disk, d.track, side);
      if (d.pos >= ring.length) d.pos %= ring.length;
      ring[d.pos] = v;
      d.pos = (d.pos + 1) % ring.length;
      d.written.add(d.track * 2 + side);
      lastWrite = hooks.now();
      d.activity = lastWrite;
    }

    // One access to the IWM space: A9-A12 pick a latch and its new state.
    function access(addr, isWrite, value) {
      const line = (addr >> 9) & 15, bit = 1 << (line >> 1);
      const before = lines;
      if (line & 1) lines |= bit; else lines &= ~bit;
      if ((lines & 8) && !(before & 8)) strobe();
      if ((before & 0x80) && !(lines & 0x80) && writing) { writing = false; flush(cur()); }
      if ((lines & 0x80) && !(before & 0x80) && enabled()) { writing = true; lastWrite = hooks.now(); }
      if ((before & 0x10) && !(lines & 0x10)) { flush(cur()); }
      const q6 = (lines & 0x40) !== 0, q7 = (lines & 0x80) !== 0;
      if (isWrite) {
        if (q6 && q7) {
          if (enabled()) writeData(value);
          else mode = value & 0x1f;
        }
        return 0xff;
      }
      if (!q7 && !q6) return enabled() ? readData() : 0xff;
      if (!q7 && q6) return (sense() << 7) | (enabled() ? 0x20 : 0) | mode;
      if (q7 && !q6) {
        // Handshake: bit 7 = ready for a byte, bit 6 = 0 after an underrun.
        const under = writing && hooks.now() - lastWrite > 300;
        return under ? 0xbf : 0xff;
      }
      return 0xff;
    }

    function insert(n, disk) {
      const d = drives[n];
      if (d.disk) flush(d);
      d.disk = disk; d.pos = 0;
    }
    function eject(n) {
      const d = drives[n];
      flush(d);
      const disk = d.disk;
      d.disk = null; d.motorOn = false;
      return disk;
    }
    function reset() {
      lines = 0; mode = 0; writing = false;
      for (const d of drives) { flush(d); d.motorOn = false; }
    }

    drives[0].present = true;
    drives[1].present = true;
    return { access, insert, eject, reset, drives, flushAll() { drives.forEach(flush); } };
  }

  return { create };
})();

if (typeof module !== 'undefined') module.exports = IWM;
