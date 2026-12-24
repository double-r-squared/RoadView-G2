import { getJSON } from './api'
import { CONDITION_URLS, type ConditionData } from './conditions'
import { log } from './debug'
import { errorText } from './types'

// Each source loads on its own. One that fails keeps what it had before.
export async function fetchConditions(accessCode: string, before: ConditionData | null): Promise<ConditionData> {
  const data: ConditionData = { flow: [], alerts: [], weather: [], passes: [], ...before }
  await Promise.all((Object.keys(CONDITION_URLS) as (keyof ConditionData)[]).map(async (key) => {
    try {
      data[key] = (await getJSON(CONDITION_URLS[key], accessCode)) as never
    } catch (err) {
      log(`[conditions] ${key}: ${errorText(err)}`)
    }
  }))
  log(`[conditions] ${data.flow.length} flow, ${data.alerts.length} alerts, ${data.weather.length} weather, ${data.passes.length} passes`)
  return data
}
