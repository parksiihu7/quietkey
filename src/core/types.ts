/** Shared types for QuietKey's routing record and report (browser + Node harness). */

export type RouteKind = 'mixnet' | 'clearnet';

export type FlowCategory =
  | 'tunnel'
  | 'rpc'
  | 'echo'
  | 'baseline'
  | 'app-asset'
  | 'navigation';

/** A declared outbound flow: every destination QuietKey can contact. */
export interface OutboundFlow {
  id: string;
  label: string;
  /** Destination shown in the report, e.g. "BSC Testnet RPC (chainId 97)". */
  destination: string;
  /** Host(s) the app contacts for this flow. */
  hosts: readonly string[];
  route: RouteKind;
  category: FlowCategory;
  /** Required for every clearnet flow: why it cannot / must not be routed. */
  clearnetReason?: string;
  notes?: string;
}

/** One observed request made through the mixnet (or a recorded guard event). */
export interface FlowObservation {
  ts: string;
  flowId: string;
  host: string;
  url: string;
  method: string;
  rpcMethod?: string;
  route: RouteKind;
  durationMs: number;
  ok: boolean;
  status?: number;
  note?: string;
}

export interface LeakGuardEvent {
  ts: string;
  url: string;
  host: string;
  via: 'fetch' | 'xhr';
  action: 'blocked' | 'logged';
  /** True when the event is our own CSP/guard canary test, not an unexpected leak. */
  canary: boolean;
}

export interface CspViolationEvent {
  ts: string;
  blockedURI: string;
  violatedDirective: string;
  effectiveDirective: string;
}

export interface SourceIpCheck {
  echoService: string;
  mixnetIp: string | null;
  directIp: string | null;
  differ: boolean | null;
  mixnetError?: string;
  directError?: string;
}

export interface BypassCheckResult {
  mechanism: string;
  result: 'PASS' | 'FAIL' | 'NOT RUN';
  summary: string;
  details: Record<string, unknown>;
  limits: string[];
}

export interface LatencyRow {
  /** Stable id of the flow, e.g. "eth_blockNumber". */
  id: string;
  label: string;
  rpcMethod: string;
  mixnetRunsMs: number[];
  directRunsMs: number[];
  mixnetMedianMs: number | null;
  directMedianMs: number | null;
  /** Notes about the actual responses (e.g. JSON-RPC error if the wallet has no tBNB). */
  notes: string[];
}

export interface ReportEnvironment {
  runtime: 'browser' | 'node';
  userAgent?: string;
  nodeVersion?: string;
  packageVersion?: string;
  chainId: number;
  chainName: string;
  rpcHosts: string[];
  generatedAt: string;
}

export interface RoutingReportData {
  title: string;
  version: string;
  environment: ReportEnvironment;
  tunnelSetupMs: number | null;
  flows: OutboundFlow[];
  observations: FlowObservation[];
  sourceIp: SourceIpCheck | null;
  bypass: BypassCheckResult[];
  latency: LatencyRow[];
  latencyRunsPerFlow: number;
  maskDirectIp: boolean;
  notes: string[];
}

export interface GuardSelfTest {
  guardDetected: boolean;
  guardError?: string;
  cspBlocked: boolean;
  cspError?: string;
  cspViolations: CspViolationEvent[];
  attemptedUrl: string;
}
