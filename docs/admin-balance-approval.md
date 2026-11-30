# 残高の初回登録・管理者承認

## 仕組み

新しいログイン画面、Auth0、OAuth、MCPサーバーは追加しない。既存のPOST /api/bank-syncを再利用する。

公開MCPの残高・明細書込みはdisabledのまま。公開MCPへ秘密情報・管理者署名を渡さない。初回登録はChatGPTが残高とME照会日を提示し、本人がその内容を承認してから、管理者用CLIで保存する。

管理者CLIには次の2つの資格情報が必要：

- BANK_SYNC_TOKEN（保存API用Bearerトークン）
- 管理者だけが持つEd25519秘密鍵

保存APIはBearerトークンに加え、対象口座・残高・照会日などの正規化した入力に対する署名を検証する。署名は保存先APIと操作種別にも紐づき、5分で期限切れ。残高・照会日を変更した要求、検証モードを保存へ変更した要求、署名なし要求は拒否する。

サーバーは秘密鍵を持たず、BANK_BALANCE_APPROVAL_PUBLIC_KEY（公開鍵）だけを保持。署名は人の内容確認を経て管理者端末で作る。承認権限の根拠は秘密鍵とAPIトークンの所持であり、ChatGPTの会話そのものをサーバーが本人認証する方式ではない。

鍵を持つ管理者は承認できる。したがって秘密鍵を公開MCP、GitHub、ブラウザ、タスク指示文、チャットに置かない。署名は短時間有効なため、同一の署名済み要求は有効期限内に再送できる。通信失敗時には残高参照APIで結果を確認してから再送する。

## 操作

1. ChatGPTで対象口座名・金融機関名を完全一致で確認し、ME保存済み残高とME照会日を提示する。照会日は銀行の更新日時ではない。
2. 本人が「この金額と照会日を保存する」と明示承認するまで保存しない。
3. 下記4項目のJSONを非公開ファイルへ保存する。

```json
{"account_name":"V NEOBANK（共有口座）","institution_name":"ドコモＳＭＴＢネット銀行","balance_yen":12345,"queried_on":"2020-01-14"}
```

上は架空の形式例で、本番へ保存しない。

4. 管理者端末で以下を実行。秘密値を引数やシェル履歴に入れない。

```sh
node --env-file=/workspace/private/futari-wallet-admin/admin.env scripts/approve-balance.js /private/path/approved-balance.json
```

5. 表示された対象口座・残高・照会日を確認し、指定の「承認 <内容ダイジェスト>」を入力。異なる入力やキャンセルでは送信しない。自動承認オプションはない。
6. 成功後に GET /api/bank?mode=balance と画面を確認する。古い照会日はupdated=falseとなり、既存値を変更しない。

現在の管理者鍵・トークンは /workspace/private/futari-wallet-admin に権限700/600で作成。Git/Vercelへのアップロード対象外。継続運用する場合は管理者所有の端末や秘密保管先へ安全に移管する。移管時も会話に秘密値を貼らない。失効・交換はサーバー公開鍵とAPIトークンを更新して行う。

## 本番の非保存検証

mode=balance-checkでは署名検証と残高テーブルの読取りだけを行い、RPCを呼ばない。署名のpurposeをcheckとして保存用saveと分離する。成功時はdry_run=true、approval_verified=true、write_executed=falseを返す。これは実残高が保存されたという意味ではない。

架空データの保存動作はローカルのモックDBで試験。本番には架空残高も実残高も、この実装作業だけでは保存しない。

## GitHub 403

**2026-11-30解決済み：** 別の権限を持つGit認証から、未反映コミットをGitHub mainへ反映した。以下は当時の記録。

git pushはPermission denied、GitHub連携のblob作成はResource not accessible by integration（403）。リポジトリ利用者のadmin/push表示とは別に、連携アプリの資格情報が書込みを許可されていない。blob作成段階で拒否されるため、今回のエラーはブランチ保護だけでは説明できない。正確なアプリ設定・組織ポリシーの内訳は未確認。

解決方法：

1. GitHub Settings → Applications → Installed GitHub Appsで、接続に使うOpenAI/Codex等のアプリにaiai1102/futari-walletが含まれるか確認。
2. 必要なContentsのRead and write権限の更新要求がある場合は受諾。組織側の承認待ちも確認。
3. ChatGPT/Codex側のGitHub接続を再接続して権限を反映。
4. 権限修正後に同じローカルコミットをpush。トークンをチャットに貼らない。

アプリ側が書込み権限を提供できない場合は、管理者自身のGit認証済み端末でコミット/bundleを取り込みpushする。公開リポジトリであることだけでは書込権限は得られない。
