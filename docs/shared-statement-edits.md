# 自動明細の表示名・メモの共有

編集できるのはお財布アプリで表示する文字のみ。2人の編集は別テーブル `wallet_statement_edits` に保存し、銀行・MEの原本、金額、残高、予算、既存同期は更新しない。原本の同日・同種別・同額・同内容が1件だけ一致する場合に限り、1トランザクションで編集を反映。番号の振り直しがあっても既存の編集は残る。同一内容が複数の時は編集も表示適用も避ける。原本が訂正された場合は別の明細として扱う。同じ行を2人が同時に編集した場合は後から保存した方で上書き。

既存の予算・手入力・銀行明細表示APIの公開条件は変更しない。追加の表示名とメモは2人のログイン後にのみ取得・編集でき、匿名や他のSupabase利用者からは取得できない。ブラウザにSupabaseの秘密鍵や更新トークンを置かず、短時間（最大15分）のHTTPS限定、HttpOnlyセッションを利用。Previewでは本番APIへのアクセスを無効化する。

## 本番反映（別途承認後）

1. 既存Supabaseプロジェクトの本人2名のAuthユーザーIDと確認済みメールを、本人確認のうえ設定する。推測では追加しない。既存メールサービスでコードが受信できることを確認。Supabaseのマジックリンクのメールが数値コード `{{ .Token }}` を含まない場合、共有プロジェクトのテンプレート変更は思い出マップのログインへ影響しうるため、先に既存テンプレートと利用状況を確認・レビューする。リンクを使う既存導線は維持する。本番で第三者へ確認のメールを送らない。既存SMTPとSupabase認証レート制限も確認。
2. 追加マイグレーションだけを対象にレビュー・適用する。既存SQLを一括で流さない。テーブルと更新RPCをservice_roleに限定し、anon/authenticatedでは直接アクセスできないことを確認。
3. VercelのProductionにのみ設定: 既存の `SUPABASE_URL`（末尾スラッシュなしHTTPS origin）、`SUPABASE_SERVICE_ROLE_KEY`、`BANK_STATEMENT_START_ON` を維持。追加の `WALLET_AUTH_ANON_KEY` は同じプロジェクトのpublishable keyまたはanon key（サービスキーは不可）、`WALLET_AUTH_ORIGIN` は実際に利用するアプリのHTTPS origin（末尾スラッシュなし）、`WALLET_AUTH_MEMBERS` は以下の形の非公開なJSONオブジェクトを指定する。
   `{"123e4567-e89b-42d3-a456-426614174000":"first@memory-map.app","123e4567-e89b-42d3-a456-426614174001":"second@memory-map.app"}`
   Vercelの `VERCEL_ENV=production` も必要。設定なし・不正・Previewは閉じる。
4. デプロイ後、2人それぞれの端末でログインし、許可済みの1行で相互に反映、戻す、ログアウト、匿名/第三者不可、金額と銀行同期に影響がないことを確認する。検証のために本番データやアカウントを作成しない。
5. 停止するにはVercelの追加ログイン設定を無効化して再デプロイする。元の取引や保存した編集は消さない。問題時はリリースのみを戻す。

事前確認資料: [SupabaseのメールOTP](https://supabase.com/docs/guides/auth/auth-email-passwordless)・[DBのアクセス制御](https://supabase.com/docs/guides/database/postgres/row-level-security)。
