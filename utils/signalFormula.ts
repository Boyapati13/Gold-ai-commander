import type { LiveSignal, ScannerResponse, SignalFormulaResult } from '../types';
import { evaluateSignalFormula as evaluateCore, buildSignalMessage as buildCore } from './signalFormulaCore.js';

export function evaluateSignalFormula(signal: LiveSignal, scanner: ScannerResponse | null, now = Date.now()): SignalFormulaResult {
  return evaluateCore(signal, scanner, now);
}

export function buildSignalMessage(signal: LiveSignal, result: SignalFormulaResult): string {
  return buildCore(signal, result);
}
