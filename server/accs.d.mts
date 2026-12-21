import type { Plugin } from 'vite';

/**
 * Optional read-only monitor contract. The ACCS examples contain no approved
 * measurements. Administrators must designate the authoritative source.
 * Field paths are own properties separated by dots, never expressions.
 */
export interface AccsResultFields {
  rows: string; // data
  experimentId: string; // experiment_id
  code: string; // experiment_code
  version: string; // current_version, never template_version
  batchId: string; // batch_id
  recordId: string; // id of this measurement
  updateId: string; // update_id of this revision of the measurement
  metric: string; // yield, purity, duration or cost
  unit: string; // %, %, min or CNY respectively
  value: string; // actual, finite numeric result
  observedAt: string; // observed_at
  updatedAt: string; // updated_at
  forecastValue: string; // forecast_value
  forecastAt: string; // forecast_at, earlier than the observation
  tolerance: string;
  source: string; // forecast_source, public plan reference only
}
export type AccsForecastFields = Pick<
  AccsResultFields,
  'rows' | 'metric' | 'unit' | 'value' | 'forecastAt' | 'tolerance' | 'source'
>;
export type AccsEnv = Readonly<
  Record<string, string | undefined> & {
    SYNAPSE_ACCS_ORIGIN?: string;
    SYNAPSE_ACCS_TOKEN?: string;
    SYNAPSE_ACCS_AUTH_SCHEME?: string;
    SYNAPSE_ACCS_ALLOW_ANONYMOUS?: string;
    SYNAPSE_ACCS_TIMEOUT_MS?: string;
    /** Fixed same-origin /base-api/ GET path with one {id} segment or query value. */
    SYNAPSE_ACCS_RESULT_PATH?: string;
    /** JSON Partial<AccsResultFields>. Default names match the comments above. */
    SYNAPSE_ACCS_RESULT_FIELDS?: string;
    /** JSON Partial<AccsForecastFields>. '{}' opts into detail.forecasts with source and value. */
    SYNAPSE_ACCS_FORECAST_FIELDS?: string;
    /** Comma-separated completion states. Default COMPLETED. */
    SYNAPSE_ACCS_COMPLETED_STATUSES?: string;
    /** Explicit UTC offset for plain local timestamps. Default +08:00. */
    SYNAPSE_ACCS_UTC_OFFSET?: string;
  }
>;
export function accsConfigured(env?: AccsEnv): boolean;
export default function accs(options?: { env?: AccsEnv; fetchImpl?: typeof fetch }): Plugin;
