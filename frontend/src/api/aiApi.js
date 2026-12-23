import api from './axios'

function buildChatPayload(payload = {}) {
  const requestBody = {
    message: payload.message,
  }

  if (payload.conversationHistory !== undefined) {
    requestBody.conversationHistory = payload.conversationHistory
  }

  if (payload.context !== undefined) {
    requestBody.context = payload.context
  }

  return requestBody
}

export async function getAiStatus() {
  const response = await api.get('/ai/status')
  return response.data
}

export async function sendAiMessage(payload) {
  const response = await api.post('/ai/chat', buildChatPayload(payload))
  return response.data
}
