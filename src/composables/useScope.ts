import { ref, watch } from 'vue';

export type LevelScope = string;

const SCOPE_STORAGE_KEY = 'nuancetem_active_scope';

const savedScope = localStorage.getItem(SCOPE_STORAGE_KEY) || 'ALL';
const currentScope = ref<LevelScope>(savedScope);

watch(currentScope, (newScope) => {
  localStorage.setItem(SCOPE_STORAGE_KEY, newScope);
});

export function useScope() {
  const setScope = (scope: LevelScope) => {
    currentScope.value = scope;
  };

  return {
    currentScope,
    setScope,
  };
}
