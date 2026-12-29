/**
 * In-memory observability bus: observed mixnet requests, leak-guard events and
 * CSP violation events feed the in-app routing report.
 */
import type { CspViolationEvent, FlowObservation, LeakGuardEvent } from '../core/types.ts';

type Listener = () => void;

export class Recorder {
  readonly observations: FlowObservation[] = [];
  readonly guardEvents: LeakGuardEvent[] = [];
  readonly cspViolations: CspViolationEvent[] = [];
  private listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  recordObservation(obs: FlowObservation): void {
    this.observations.push(obs);
    if (this.observations.length > 500) this.observations.shift();
    this.emit();
  }

  recordGuardEvent(ev: LeakGuardEvent): void {
    this.guardEvents.push(ev);
    this.emit();
  }

  recordCspViolation(ev: CspViolationEvent): void {
    this.cspViolations.push(ev);
    this.emit();
  }

  unexpectedGuardLeaks(): LeakGuardEvent[] {
    return this.guardEvents.filter((e) => !e.canary);
  }

  snapshotObservations(): FlowObservation[] {
    return [...this.observations];
  }

  snapshotGuardEvents(): LeakGuardEvent[] {
    return [...this.guardEvents];
  }

  snapshotCspViolations(): CspViolationEvent[] {
    return [...this.cspViolations];
  }
}

export const recorder = new Recorder();
