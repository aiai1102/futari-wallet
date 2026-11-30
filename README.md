# ふたりのお財布

VercelのAPIとSupabaseで、手入力の支出・入金、月別予算、デフォルト予算を管理します。

V NEOBANK（共有口座）の残高カードを追加しています。残高は月間予算とは別に表示し、ME照会日と銀行側の更新日時を区別します。

```sh
npm ci
npm test
npm run dev
```

必要なサーバー環境変数：`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`。銀行更新APIを使う場合は `BANK_SYNC_TOKEN`（32文字以上）も必要です。秘密値をフロント・Git・ログに入れないでください。

- 残高参照：`GET /api/bank?mode=balance`
- 残高保存：`POST /api/bank-sync`（Bearer認証、`mode: "balance"`）
- 本番SQL：`supabase/migrations/202611150002_wallet_bank_balance_only.sql`

残高が未登録なら0円ではなく「未取得」を表示します。公開MCPの残高書込みは、呼び出し元を制限できるまで無効です。

既存家計簿APIの未認証閲覧・更新・削除と銀行残高の公開閲覧は、現在の運用上の未解決リスクです。

残高保存には管理者署名も必要です。[初回登録・管理者承認の手順](docs/admin-balance-approval.md)を参照してください。公開MCPの書込みは引き続き無効です。

管理者の継続承認による[非公開の残高自動同期](docs/unattended-balance-sync.md)は毎日07:00（日本時間）に実行します。ME取得に成功した対象口座のみ署名し、新しい照会日、または同じ照会日で金額が変わった残高を保存します。

[明細の自動取得と予算反映](docs/automatic-statements.md)は2026-11-30に本番稼働しました。開設月の2026-10-01からの履歴を取り込み、既存の朝7時タスクで継続します。残高同期・月間予算・手動登録を維持します。

共有アルバム側から開くための[担当者向け引き継ぎ](docs/album-integration-handoff.md)。2026-11-30に未反映だった8コミットをGitHub mainへ反映し、GitHub mainが本番ソース（d595b01）を含む最新版になりました。
