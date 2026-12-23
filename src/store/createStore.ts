import { configureStore } from '@reduxjs/toolkit';
import { adguardApi } from '../servers/adguard/api';
import { piholeApi } from '../servers/pihole/api';
import changeLogReducer from './changeLogSlice';
import { listenerMiddleware } from './listeners';
import piholeUiReducer from './piholeSlice';
import sessionReducer from './sessionSlice';
import troubleshootReducer from './troubleshootSlice';

export function createAppStore() {
  return configureStore({
    reducer: {
      piholeUi: piholeUiReducer,
      session: sessionReducer,
      changeLog: changeLogReducer,
      troubleshoot: troubleshootReducer,
      [piholeApi.reducerPath]: piholeApi.reducer,
      [adguardApi.reducerPath]: adguardApi.reducer,
    },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware()
        .prepend(listenerMiddleware.middleware)
        .concat(piholeApi.middleware, adguardApi.middleware),
  });
}

export type AppStore = ReturnType<typeof createAppStore>;
