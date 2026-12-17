<template>
  <div class="login-page">
    <form class="login-card" @submit.prevent="submit">
      <h1 class="login-title">KExplorer</h1>
      <p class="login-subtitle">请输入访问密码</p>
      <input
        v-model="password"
        class="login-input"
        data-testid="login-password"
        type="password"
        placeholder="访问密码"
        autocomplete="current-password"
        autofocus
      />
      <p v-if="error" class="login-error" data-testid="login-error" role="alert">{{ error }}</p>
      <button
        class="login-submit"
        data-testid="login-submit"
        type="submit"
        :disabled="loading || !password"
      >
        {{ loading ? '正在登录…' : '登录' }}
      </button>
    </form>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { api } from '@/api/client'
import { ApiError } from '@/api/types'

const emit = defineEmits<{
  (e: 'success'): void
}>()

const password = ref('')
const loading = ref(false)
const error = ref('')

async function submit(): Promise<void> {
  if (loading.value || !password.value) return
  loading.value = true
  error.value = ''
  try {
    await api.login(password.value)
    emit('success')
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '登录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
/* 抽取的 kodbox.css 会把全局 box-sizing 重置为 content-box，
   这里显式声明 border-box，保证输入框、按钮与卡片等宽。 */
.login-page,
.login-card,
.login-input,
.login-submit {
  box-sizing: border-box;
}

.login-page {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-height: 100%;
  padding: 24px;
  overflow: hidden;
}

.login-card {
  display: flex;
  flex-direction: column;
  width: 340px;
  max-width: 100%;
  padding: 32px 30px 30px;
  background: #fff;
  border: 1px solid var(--ks-border, #e6e8eb);
  border-radius: 10px;
  box-shadow: 0 16px 48px rgba(16, 28, 44, 0.18);
}

.login-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  color: var(--ks-text, #333);
  text-align: center;
}

.login-subtitle {
  margin: 6px 0 22px;
  font-size: 13px;
  color: var(--ks-text-secondary, #888);
  text-align: center;
}

.login-input {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  font-size: 14px;
  color: var(--ks-text, #333);
  background: #fff;
  border: 1px solid var(--ks-border, #e6e8eb);
  border-radius: 6px;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.login-input::placeholder {
  color: var(--ks-text-secondary, #888);
}

.login-input:focus {
  border-color: var(--ks-accent, #108ee9);
  box-shadow: 0 0 0 2px rgba(16, 142, 233, 0.15);
}

.login-error {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #e5484d;
}

.login-submit {
  height: 38px;
  margin-top: 18px;
  font-size: 14px;
  color: #fff;
  background: var(--ks-accent, #108ee9);
  border: 0;
  border-radius: 6px;
  transition: background-color 0.15s ease;
}

.login-submit:hover:not(:disabled) {
  background: #0d84dd;
}

.login-submit:disabled {
  color: #fff;
  cursor: not-allowed;
  background: #9dcdf3;
}
</style>
