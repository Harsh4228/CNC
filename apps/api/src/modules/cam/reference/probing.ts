// Probing words, as published. Only Haas (maker's manual, earlier research) and Fanuc (secondary sources only) are written.
// Siemens, Heidenhain, Renishaw macros and Mitsubishi: NO primary source was found, so NOTHING is written for them (see PROBE_NOT_FOUND).
import type { Sourced } from './types'

export type ProbeControl = 'HAAS' | 'FANUC'
export interface ProbeWord extends Sourced { control: ProbeControl; word: string; meaning: string; rule: string }

/** Haas G31 skip: feed must be below this (mm/min) */
export const PROBE_FEED_CAP = 2500

const w = (control: ProbeControl, word: string, meaning: string, rule: string, source: string, confidence: ProbeWord['confidence'], note?: string): ProbeWord =>
  ({ control, word, meaning, rule, source, confidence, note })

export const PROBE_WORDS: ProbeWord[] = [
  w('HAAS', 'G31', 'Skip move: moves to the end point and stops when the probe signal comes', 'Needs a feed word; no G41/G42 (cutter compensation) active; feed below F2500 mm/min', 'haas-mill-gcodes', 'medium', 'Not re-read in this build (page answered 403); taken from the earlier research of the maker manual'),
  w('HAAS', '#5061 to #5066', 'Skip position per axis (X, Y, Z, A, B, C) where the probe signal came', 'Read right after the G31 block', 'haas-macros', 'medium'),
  w('HAAS', 'M79', 'Alarm if the G31 move got no probe signal (M78 is the opposite: alarm if it did)', 'Put in the block after G31', 'haas-macros', 'medium'),
  w('HAAS', '#3000=n (message)', 'Programmed alarm: stops motion and shows the message', 'Use for no touch, already triggered, out of tolerance', 'haas-macros', 'medium'),
  w('HAAS', 'No signal', 'With no probe signal the recorded position is the END of the programmed move', 'Compare the skip position with the commanded end point; do not trust a value that equals it', 'haas-macros', 'medium', 'Stated in the earlier research; not re-read'),
  w('FANUC', 'G31', 'Skip move: moves to the end point and stops when the skip signal comes', 'Needs a feed word; no cutter compensation; check your manual for the feed limit', 'fanuc-secondary', 'medium', 'Secondary sources only'),
  w('FANUC', '#5061 to #5066', 'Skip position per axis where the signal came', 'Read right after the G31 block', 'fanuc-secondary', 'medium', 'Secondary sources only'),
  w('FANUC', '#3000=n (message)', 'Programmed alarm that stops the program', 'Message in brackets after the number', 'fanuc-secondary', 'low', 'Secondary sources only; Fanuc has no M79 row here, so the end-point comparison is the only miss check'),
]

export interface ProbeNotFound { control: string; topic: string; text: string }
export const PROBE_NOT_FOUND: ProbeNotFound[] = [
  { control: 'SIEMENS', topic: 'MEASURE / measuring cycles', text: 'No primary source was found, so nothing is written. Type your own macro lines in the typed-template path.' },
  { control: 'HEIDENHAIN', topic: 'TCH PROBE cycles', text: 'No primary source was found, so nothing is written. Type your own lines in the typed-template path.' },
  { control: 'RENISHAW', topic: 'G65 P98xx macros (Inspection Plus and others)', text: 'No primary source was found, so nothing is written. Type the macro calls from your probe manual in the typed-template path.' },
  { control: 'MITSUBISHI', topic: 'Skip variables', text: 'No primary source was found, so nothing is written. Type your own lines in the typed-template path.' },
]
