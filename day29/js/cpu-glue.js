// Glue between the SAE 68000 core (js/vendor/sae-cpu.js, from the Scripted Amiga Emulator)
// and this Macintosh Plus emulator. The core expects a set of SAE globals: configuration,
// memory accessors, an event/cycle hook and a small "m68k" object that handles interrupts,
// STOP and RESET. Everything Amiga-specific is replaced here by calls into CPUGLUE.bus.
'use strict';

/* ---- constants the core reads ---- */
var SAEE_None = 0, SAEE_CPU_Internal = 20, SAEE_CPU_Requires68020 = 21;
var SAEC_Config_CPU_Model_68000 = 68000, SAEC_Config_CPU_Model_68010 = 68010;
var SAEC_Config_CPU_Model_68020 = 68020, SAEC_Config_CPU_Model_68030 = 68030;
var SAEC_Config_CPU_Model_68040 = 68040, SAEC_Config_CPU_Model_68060 = 68060;
var SAEC_Config_CPU_Speed_Maximum = -1, SAEC_Config_CPU_Speed_Original = 0;
var SAEC_Events_CYCLE_UNIT = 512;           // the core counts 256 units per CPU clock
var SAEC_Memory_banktype_FAST32 = 0;
var SAEC_Playfield_CLOCK_PAL = 3546895, SAEC_Playfield_CLOCK_NTSC = 3579545;
var SAEC_CPU_halt_BUS_ERROR_DOUBLE_FAULT = 1, SAEC_CPU_halt_DOUBLE_FAULT = 2;

var SAEC_spcflag_STOP = 2, SAEC_spcflag_COPPER = 4, SAEC_spcflag_INT = 8, SAEC_spcflag_BRK = 16;
var SAEC_spcflag_TRACE = 64, SAEC_spcflag_DOTRACE = 128, SAEC_spcflag_DOINT = 256;
var SAEC_spcflag_MODE_CHANGE = 8192, SAEC_spcflag_CHECK = 32768;

var SAEV_spcflags = 0;
var SAEV_AutoConf_boot_rom_type = 0, SAEV_AutoConf_base = 0xe80000;
var SAEV_Memory_cloantoRom = false;

var SAEV_config = {
  cpu: {
    model: SAEC_Config_CPU_Model_68000,
    compatible: false,        // fast core (no prefetch emulation): the Mac ROM does not need it
    addressSpace24: true,
    speed: SAEC_Config_CPU_Speed_Original,
    speedThrottle: 0,
    clock: { multiplier: 0, frequency: 0 },
    resetDelay: false
  },
  chipset: { ntsc: true, mbdmac: 0 },
  memory: { ramsey: { lowSize: 0 } }
};

function SAEF_setSpcFlags(x) { SAEV_spcflags |= x; }
function SAEF_clrSpcFlags(x) { SAEV_spcflags &= ~x; }
function SAEF_log() { }
function SAEF_warn() { if (CPUGLUE.debug) console.warn(sprintf.apply(null, arguments)); }
function SAEF_error() { console.error(sprintf.apply(null, arguments)); }
function SAEF_fatal(code, msg) { throw new Error(msg); }
function SAEF_assert(c) { if (!c) throw new Error('assertion failed'); }

// Tiny printf, only for the core's debug strings (%d %x %s %c with width and zero padding).
function sprintf(fmt) {
  let i = 1; const args = arguments;
  return String(fmt).replace(/%(0?)(\d*)(?:\.\d+)?([dxXsfc%])/g, (m, z, w, t) => {
    if (t === '%') return '%';
    let v = args[i++], s;
    if (t === 'd') s = String(v | 0);
    else if (t === 'x') s = (v >>> 0).toString(16);
    else if (t === 'X') s = (v >>> 0).toString(16).toUpperCase();
    else if (t === 'f') s = Number(v).toFixed(3);
    else if (t === 'c') s = String.fromCharCode(v);
    else s = String(v);
    w = parseInt(w || '0');
    while (s.length < w) s = (z ? '0' : ' ') + s;
    return s;
  });
}

/* ---- memory: everything goes to CPUGLUE.bus (the Mac address decoder) ---- */
// The 68000 has 24 address lines; the Mac II's 68020 has 32 (its bus maps them itself).
// Fast path: below glueRamTop the address is plain RAM (glueRam[a]), as the machine says
// through CPUGLUE.setRam whenever its ROM overlay changes; most accesses, instruction
// fetches included, are there and skip the address decoder. glueRamTop = 0 turns it off.
var glueRam = new Uint8Array(4), glueRamTop = 0, glueMask = 0xffffff, glueBus = null;
function SAER_Memory_get8(a) {
  a = (a & glueMask) >>> 0;
  return a < glueRamTop ? glueRam[a] : glueBus.r8(a);
}
function SAER_Memory_get16(a) {
  a = (a & glueMask) >>> 0;
  return a + 1 < glueRamTop ? (glueRam[a] << 8) | glueRam[a + 1] : glueBus.r16(a);
}
function SAER_Memory_get32(a) {
  a = (a & glueMask) >>> 0;
  return a + 3 < glueRamTop ? ((glueRam[a] << 24) | (glueRam[a + 1] << 16) | (glueRam[a + 2] << 8) | glueRam[a + 3]) >>> 0 : ((glueBus.r16(a) << 16) | glueBus.r16(((a + 2) & glueMask) >>> 0)) >>> 0;
}
function SAER_Memory_put8(a, v) {
  a = (a & glueMask) >>> 0;
  if (a < glueRamTop) glueRam[a] = v; else glueBus.w8(a, v & 0xff);
}
function SAER_Memory_put16(a, v) {
  a = (a & glueMask) >>> 0;
  if (a + 1 < glueRamTop) { glueRam[a] = v >> 8; glueRam[a + 1] = v; } else glueBus.w16(a, v & 0xffff);
}
function SAER_Memory_put32(a, v) {
  a = (a & glueMask) >>> 0;
  if (a + 3 < glueRamTop) { const r = glueRam; r[a] = v >>> 24; r[a + 1] = v >> 16; r[a + 2] = v >> 8; r[a + 3] = v; return; }
  glueBus.w16(a, (v >>> 16) & 0xffff); glueBus.w16(((a + 2) & glueMask) >>> 0, v & 0xffff);
}
var SAER_Memory_getInst16 = SAER_Memory_get16;
var SAER_Memory_getInst32 = SAER_Memory_get32;

// The core fetches instructions through 64K "banks"; all of them point to the same decoder.
var SAER_Memory_banks = (() => {
  const bank = { getInst16: SAER_Memory_get16, getInst32: SAER_Memory_get32, name: 'mac', start: 0, check: () => true };
  const a = new Array(65536);
  for (let i = 0; i < 65536; i++) a[i] = bank;
  return a;
})();
var SAER_Memory_banktype = new Uint8Array(65536).fill(1);
var SAER_Memory_cachable = new Uint8Array(65536);
function SAER_Memory_getBank() { return SAER_Memory_banks[0]; }

/* ---- the SAER object: events (cycle counting) and m68k (interrupts, STOP, RESET) ---- */
var SAER_CPU_regs = null, SAER_CPU_setPC = null, SAER_CPU_getPC = null;
var SAER_CPU_exception = null, SAER_CPU_run_func = null, SAER_CPU_fill_prefetch = null;
var SAEV_CPU_cycles = 0;

var SAER = {
  memory: { a3000_fakekick() { } },
  autoconf: { m68k_handle_trap() { } },
  gui: { data: {}, led() { } },
  // Called by the core with the cycles of the previous instruction (256 units per CPU clock).
  // In the run loop it comes after the opcode fetch and before the opcode runs: the place
  // where coprocessor (F-line) instructions are handed to an FPU emulator, if the machine
  // has one. A handled instruction becomes a NOP, with the PC already past it.
  events: {
    do_cycles(c) {
      CPUGLUE.bus.cycles(c >> 8);
      const r = SAER_CPU_regs;
      if (CPUGLUE.pendingFault) CPUGLUE.fixFaultFrame();
      // RTD #d (68010+): the core adds d to the PC instead of the stack pointer.
      if (r.opcode === 0x4e74 && SAEV_config.cpu.model >= SAEC_Config_CPU_Model_68010) {
        const pc = SAER_CPU_getPC(), sp = r.a[7] >>> 0;
        const d = (SAER_Memory_get16(pc) << 16) >> 16;
        r.a[7] = (sp + 4 + d) >>> 0;
        SAER_CPU_setPC(SAER_Memory_get32(sp));
        r.opcode = 0x4e71;
        return;
      }
      if (CPUGLUE.fpu && (r.opcode & 0xf000) === 0xf000) {
        if (CPUGLUE.declined === r.instruction_pc) { CPUGLUE.declined = -1; return; }   // its line-F exception
        if (CPUGLUE.fpu.execute(r.opcode, r.instruction_pc)) r.opcode = 0x4e71;
        else CPUGLUE.declined = r.instruction_pc;
      }
    }
  },
  m68k: {
    halted: 0, haltedBeforeReset: 0, stopped: false,
    // RESET reaches the peripherals; on the Mac that brings back the ROM overlay at 0, so
    // RAM code that runs RESET (Restart) vanishes under the PC. A real 68000 has already
    // prefetched the next instruction, normally JMP (An) to the ROM: run that jump (as UAE).
    cpureset() {
      const bus = CPUGLUE.bus, pc = SAER_CPU_getPC();
      const ins = bus.r16((pc & CPUGLUE.mask) >>> 0);
      bus.resetInstruction();
      if (bus.r16((pc & CPUGLUE.mask) >>> 0) === ins) return;
      if ((ins & 0xfff8) === 0x4ed0) SAER_CPU_setPC(SAER_CPU_regs.a[ins & 7]);
      else if (CPUGLUE.debug) console.warn('RESET: code vanished, next opcode ' + ins.toString(16));
    },
    cpu_halt(id) {
      if (this.halted) return;
      this.halted = id;
      SAER_CPU_regs.intmask = 7;
      SAEF_setSpcFlags(SAEC_spcflag_BRK);
      CPUGLUE.bus.halted(id);
    },
    m68k_setstopped() { this.stopped = true; SAEF_setSpcFlags(SAEC_spcflag_STOP); },
    m68k_resumestopped() { this.stopped = false; SAEF_clrSpcFlags(SAEC_spcflag_STOP); },
    doint() { SAEF_setSpcFlags(SAEC_spcflag_INT); },
    doint_trace(t) {
      SAEF_setSpcFlags(SAEC_spcflag_INT);
      if (t) SAEF_setSpcFlags(SAEC_spcflag_TRACE); else SAEF_clrSpcFlags(SAEC_spcflag_TRACE);
    },
    // Returns true to leave the run loop (end of a time slice).
    do_specialties() {
      if (this.halted) return true;
      if (SAEV_spcflags & SAEC_spcflag_DOTRACE) SAER_CPU_exception(9);
      // STOP: burn time until an interrupt arrives or the slice ends.
      while ((SAEV_spcflags & SAEC_spcflag_STOP) && !(SAEV_spcflags & SAEC_spcflag_BRK)) {
        CPUGLUE.bus.idle();
        if (SAEV_spcflags & (SAEC_spcflag_INT | SAEC_spcflag_DOINT)) {
          SAEF_clrSpcFlags(SAEC_spcflag_INT | SAEC_spcflag_DOINT);
          const lev = CPUGLUE.bus.intLevel();
          if (lev > SAER_CPU_regs.intmask || lev === 7) this.interrupt(lev);
        }
      }
      if (SAEV_spcflags & SAEC_spcflag_TRACE) {
        if (SAER_CPU_regs.t1) { SAEF_clrSpcFlags(SAEC_spcflag_TRACE); SAEF_setSpcFlags(SAEC_spcflag_DOTRACE); }
      }
      if (SAEV_spcflags & (SAEC_spcflag_INT | SAEC_spcflag_DOINT)) {
        SAEF_clrSpcFlags(SAEC_spcflag_INT | SAEC_spcflag_DOINT);
        const lev = CPUGLUE.bus.intLevel();
        if (lev > 0 && (lev > SAER_CPU_regs.intmask || lev === 7)) this.interrupt(lev);
      }
      if (SAEV_spcflags & SAEC_spcflag_BRK) { SAEF_clrSpcFlags(SAEC_spcflag_BRK); return true; }
      return false;
    },
    interrupt(lev) {
      this.stopped = false;
      SAEF_clrSpcFlags(SAEC_spcflag_STOP);
      SAER_CPU_exception(lev + 24);    // autovector: the bus returns 24 + level at $FFFFFx
      SAER_CPU_regs.intmask = lev;
      SAEF_setSpcFlags(SAEC_spcflag_INT);
    }
  }
};

// Public face of the CPU for the rest of the emulator.
var CPUGLUE = {
  debug: false,
  bus: null,          // set by the machine: { r8, r16, w8, w16, cycles, idle, intLevel, resetInstruction, halted }
  fpu: null,          // optional 68881: { execute(opcode, pc) -> true if handled }
  mask: 0xffffff,     // address lines
  declined: -1,
  // model: 68000 (Mac Plus, 24-bit addresses) or 68020 (Mac II: full 32-bit addresses, which
  // its bus maps as the address map unit does in 24- or 32-bit mode).
  init(bus, model) {
    this.bus = bus; glueBus = bus; glueRamTop = 0;
    this.fpu = null;
    SAEV_config.cpu.model = model || SAEC_Config_CPU_Model_68000;
    SAEV_config.cpu.addressSpace24 = SAEV_config.cpu.model < SAEC_Config_CPU_Model_68020;
    this.mask = SAEV_config.cpu.addressSpace24 ? 0xffffff : 0xffffffff;
    glueMask = this.mask;
    SAER.cpu = new SAEO_CPU();
    const err = SAER.cpu.setup();
    if (err !== SAEE_None) throw new Error('68000 core setup failed: ' + err);
  },
  reset() {
    SAEV_spcflags = 0;
    SAER.m68k.halted = 0;
    SAER.m68k.stopped = false;
    SAER.cpu.reset(true);
  },
  // Run until the bus asks for a break (CPUGLUE.stop()).
  run() { SAER_CPU_run_func(); },
  stop() { SAEF_setSpcFlags(SAEC_spcflag_BRK); },
  irqChanged() { SAEF_setSpcFlags(SAEC_spcflag_INT); },
  regs() { return SAER_CPU_regs; },
  // The machine's RAM that the CPU reaches directly at addresses below top (top = 0: none,
  // e.g. while the ROM overlay covers address 0).
  setRam(ram, top) { glueRam = ram || glueRam; glueRamTop = ram ? Math.min(top, ram.length) : 0; },
  setPC(pc) { SAER_CPU_setPC(pc >>> 0); },
  // A bus error on the access in progress (empty NuBus slots): the core unwinds and takes
  // exception 2.
  busError(addr, read, size) {
    if (SAEV_config.cpu.model >= SAEC_Config_CPU_Model_68020) this.pendingFault = { addr: addr >>> 0, read, size };
    SAER.cpu.exception2(addr, read ? 1 : 0, size, 5);
  },
  pendingFault: null,
  // The core stacks the 68020 long bus fault frame (format $B) with its special status word
  // one word too early and without DF. Handlers look at it (System 7's slot probing wants
  // DF and RW set, the fault address at +16, to resume at its own address), so put it right
  // when the handler starts: SSW at +10 = DF, RW for a read, size, function code.
  fixFaultFrame() {
    const f = this.pendingFault, sp = SAER_CPU_regs.a[7] >>> 0;
    this.pendingFault = null;
    if ((SAER_Memory_get16(sp + 6) >> 12) !== 0xb) return;
    const sr = SAER_Memory_get16(sp);
    const ssw = 0x100 | (f.read ? 0x40 : 0) | (f.size === 1 ? 0x10 : f.size === 2 ? 0x20 : 0) | ((sr & 0x2000) ? 5 : 1);
    SAER_Memory_put16(sp + 8, 0); SAER_Memory_put16(sp + 10, ssw);
    SAER_Memory_put16(sp + 12, 0); SAER_Memory_put16(sp + 14, 0);
    SAER_Memory_put32(sp + 16, f.addr);
  },
  pc() { return SAER_CPU_getPC(); }
};

if (typeof module !== 'undefined') module.exports = CPUGLUE;
