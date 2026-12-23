import type { ServerType } from '../types/models';
import { adguardApi } from './adguard/api';
import { piholeApi } from './pihole/api';
import type { SharedEndpointName } from './types';

/**
 * Table 1, for code outside React components (store listeners, background
 * tasks): each server's endpoints. Use them with `initiate`, `select` and
 * `util`, e.g. `store.dispatch(serverEndpoints[type].getSummary.initiate())`.
 *
 * `satisfies` makes TypeScript fail if a server is missing a shared endpoint.
 */
export const serverEndpoints = {
  pihole: {
    getSummary: piholeApi.endpoints.getSummary,
    getHistory: piholeApi.endpoints.getHistory,
    getTopDomains: piholeApi.endpoints.getTopDomains,
    getTopClients: piholeApi.endpoints.getTopClients,
    getQueries: piholeApi.endpoints.getQueries,
    getBlocking: piholeApi.endpoints.getBlocking,
    setBlocking: piholeApi.endpoints.setBlocking,
    getDomains: piholeApi.endpoints.getDomains,
    addDomain: piholeApi.endpoints.addDomain,
    deleteDomain: piholeApi.endpoints.deleteDomain,
    testConnection: piholeApi.endpoints.testConnection,
    getDeviceQueries: piholeApi.endpoints.getDeviceQueries,
    getLogSettings: piholeApi.endpoints.getLogSettings,
    getDevices: piholeApi.endpoints.getDevices,
  },
  adguard: {
    getSummary: adguardApi.endpoints.getSummary,
    getHistory: adguardApi.endpoints.getHistory,
    getTopDomains: adguardApi.endpoints.getTopDomains,
    getTopClients: adguardApi.endpoints.getTopClients,
    getQueries: adguardApi.endpoints.getQueries,
    getBlocking: adguardApi.endpoints.getBlocking,
    setBlocking: adguardApi.endpoints.setBlocking,
    getDomains: adguardApi.endpoints.getDomains,
    addDomain: adguardApi.endpoints.addDomain,
    deleteDomain: adguardApi.endpoints.deleteDomain,
    testConnection: adguardApi.endpoints.testConnection,
    getDeviceQueries: adguardApi.endpoints.getDeviceQueries,
    getLogSettings: adguardApi.endpoints.getLogSettings,
    getDevices: adguardApi.endpoints.getDevices,
  },
} satisfies Record<ServerType, Record<SharedEndpointName, unknown>>;
