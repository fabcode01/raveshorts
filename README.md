# RaveShorts (Next.js + Firebase Realtime Database)

Assista YouTube Shorts em grupo com votação unânime por scroll para pular de vídeo.

## Como rodar localmente

1. Crie um projeto no [Firebase Console](https://console.firebase.google.com/).
2. Ative o **Realtime Database** (em modo de teste ou usando `database.rules.json`).
3. Registre um app Web no projeto e copie as credenciais.
4. Renomeie `.env.local.example` para `.env.local` e preencha suas chaves.
5. Instale e rode:

```bash
npm install
npm run dev
```

6. Abra `http://localhost:3000`, crie uma sala como Host e abra o link `/sala/CODIGO` em outra aba ou celular para testar em tempo real.
