import { setupListeners } from '@reduxjs/toolkit/query/react';
import { AppState } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { createAppStore } from './createStore';

export { createAppStore };

export const store = createAppStore();

// Drive RTK Query's refetchOnFocus from the app coming back to the foreground.
setupListeners(store.dispatch, (dispatch, { onFocus, onFocusLost }) => {
  const subscription = AppState.addEventListener('change', (status) => {
    dispatch(status === 'active' ? onFocus() : onFocusLost());
  });
  return () => subscription.remove();
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
