# カップル共有アルバム担当者への引き継ぎ

作成日：2026-11-30（日本時間）。対象は既存の「ふたりのお財布」を共有アルバムWebアプリから開けるようにする作業。

## まず実施すること

アルバムに「ふたりのお財布」ボタンを追加し、次の既存URLを開く。お財布の複製や銀行同期の再実装は不要。

**https://futari-wallet-six.vercel.app**

推奨は別タブで開くリンク。元のアルバム画面を残せる。

```html
<a href="https://futari-wallet-six.vercel.app"
   target="_blank" rel="noopener noreferrer">
  ふたりのお財布を開く
</a>
```

アルバムの既存の画面構成・デザインに合わせて設置する。アルバム側のリポジトリ名・URLは本引き継ぎでは未確認。担当者が正しいリポジトリと本番環境を特定してから変更する。「思い出マップ」と同じアプリとは決めつけない。

このリンク追加だけなら、お財布のコード・DB・秘密情報・環境変数・タスクの変更は不要。アルバム側で新たなSupabase接続や銀行API呼び出しを行う必要もない。

## ソースの所在：必読

| 項目 | 現状 |
|---|---|
| 正しいGitHub | https://github.com/aiai1102/futari-wallet |
| ブランチ | main |
| GitHub mainの確認済み先頭 | 972ca5d38a38b00eb1a5cb5c634cca97e5a2779c（旧版） |
| 作業用リポジトリ | /workspace/futari-wallet |
| 現行本番コードのコミット | d595b01（明細同期本体はb762821を含む） |
| 引き継ぎ作成前のローカル先頭 | 78061fc（本番反映記録・タスク指示文の追加） |
| 現行の本番リリース用ディレクトリ | /workspace/releases/futari-wallet-statements |
| 同梱ソース | futari-wallet-source-20261130.zip（この文書を含む追跡済みファイル） |

**GitHub mainと本番は一致していない。GitHubをcloneしただけでは、現在の残高・明細自動同期は揃わない。**

GitHubの書込み権限不足による403が以前の作業で発生したため、本番はVercelへ直接デプロイした。この引き継ぎではpushを再実行していない。mmn0924/futari-walletは別リポジトリなので使わない。

お財布のコード変更が必要な場合は、同梱ソースまたは上記ローカルリポジトリを起点にする。ZIPには.gitを含めないため、ローカルのnpm実行用にそのまま展開できる。GitHubに合流する際は旧mainとの差分を確認し、変更を取り込んでから権限のある管理者がpushする。旧mainをそのままVercelへ再デプロイすると現在の機能を失うおそれがある。

作業ディレクトリには古い未追跡の試作ファイルも残っている。ZIPはGit追跡済みファイルだけで作成し、それらの試作・秘密ファイル・バックアップ・実明細を含めない。特に古い試作の202611140001_wallet_bank.sqlは適用しない。

## 本番構成

- フロント：index.html。月の残り予算、共有口座残高、入出金履歴、補助用の手動登録。
- ホスティング・API：Vercel。プロジェクト名 futari-wallet。
- VercelプロジェクトID：prj_gIYiJzVjkyM9IhA1mq2bEJXzbdmn。
- 現行デプロイID：dpl_tGb59mbyNFF9uQ7UkfDNXHD3PvYN。
- デプロイ固有URL：https://futari-wallet-fwaqvicy8-ryos-projects-ccd13a29.vercel.app （接続には固定の本番URLを使う）。
- DB：Supabase couple-memory-map、Project ID ytwadqmzgwdqejbvmocc。
- Supabaseは思い出マップと共用。無関係なテーブル・設定は変更しない。

### 主なファイル

| ファイル | 役割 |
|---|---|
| index.html | 既存画面と月別集計・手入力フォーム |
| api/transactions.js | 手入力の取得・登録・編集・削除 |
| api/budget.js | 月別予算・デフォルト予算 |
| api/bank.js | 保存済み口座残高の参照 |
| api/bank-statements.js | 月内の全明細・取得済み日・未取得日 |
| api/bank-sync.js | 認証・管理者署名を検証する保存API |
| lib/statement-ledger.js | 手入力と自動明細の予算集計 |
| lib/statements.js | 口座・取得期間・完全性・金額の検証 |
| lib/balance-approval.js | 管理者署名と検証 |
| scripts/sync-balance-unattended.js | 非公開環境での残高同期 |
| scripts/sync-statements-unattended.js | 非公開環境での明細同期・取得期間計画 |
| tasks/unattended-bank-production-prompt.txt | 稼働中の既存タスクへ設定した指示文 |
| docs/automatic-statements.md | 明細の設計・反映手順・制約 |

## データと予算の仕様

対象口座は次の両方の完全一致のみ。

- 口座名：V NEOBANK（共有口座）
- 金融機関名：ドコモＳＭＴＢネット銀行

金融機関名だけで識別しない。他口座を保存・表示しない。

| テーブル | 用途 |
|---|---|
| wallet_transactions | 既存の手入力明細 |
| wallet_budgets | 既存の月別予算 |
| wallet_settings | 既存のデフォルト予算等 |
| wallet_bank_balances | 最新の実口座残高・ME照会日 |
| wallet_bank_statement_days | 対象口座の日別明細。0件の日も保存 |
| wallet_bank_statement_versions | 訂正・削除前の過去版を保持 |

予算の計算は「月間予算 − 計上対象の支出合計」。口座残高とは別の数値。入金は履歴・合計に表示するが、残り予算は増やさない。月別予算がない月は設定済みデフォルト予算を使用する。

開設月の2026-10-01から2026-11-29まで初回取込済み。取込時点の手入力は0件。以後の現金払い等のために手動登録・編集・削除を維持する。

MEには固定取引IDがない。日別の完全な一覧を正規化し、同一内容の複数行も件数を維持して照合する。再取得は加算せず、訂正・削除は一覧を更新する。同日・同種別・同額の手入力がある場合は、該当ME明細を重複候補として計上保留にし、手入力は消さない。ME行のidは画面用であり、外部連携の永続的な取引IDとして利用しない。

### SQL適用状況

次は既に本番へ適用済み。アルバム連携のために再実行しない。

- 202611150002_wallet_bank_balance_only.sql
- 20261117155145_wallet_balance_daily_guard.sql
- 20261117230659_wallet_balance_same_day_changes.sql（残高の同日・金額変更を許可）
- 20261130043140_wallet_bank_statements.sql（追加明細テーブル・同期関数）

supabase db pushで未適用の試作SQLを一括適用しない。DBの初期化・既存予算や履歴の削除は禁止。

## 毎日の更新：既存運用を継続する

管理は既存のChatGPTタスク「V NEOBANK残高自動同期」が担当。名前は残高同期だが、指示文には残高と明細の両方が入っている。

- 実行：毎日07:00、Asia/Tokyo。
- 引き継ぎ時点の次回：2026-12-01 07:00 JST。
- 経路：ChatGPTのME連携 → 対象口座だけを抽出 → 非公開Cloud環境 → 管理者署名付きAPI → Supabase → 参照検証。
- 公開MCPは使用しない。新規タスク、Vercel Cron、アルバム側の定期処理は追加しない。
- 残高と明細の処理を分離し、成否も別々に報告する。
- 明細は前日まで。未取得日と直近31日を再照合する。31日より前の既取得明細の訂正は日常の再照合対象外で、必要時に期間指定の再照合を行う。
- MEの500件超エラーは日境界で分割。取得漏れ・エラー・曖昧な口座・完全性不明の範囲を保存しない。
- 失敗時は前回データを保持。Cloud環境自体が起動しなければローカルログは残せず、ChatGPTのタスク結果へ失敗を報告する。

アルバムの担当はこの更新処理を置き換えない。共有リンクを設置するだけで、これまでどおり更新される。

## 秘密情報と設定

**リンク追加のために、以下の秘密情報をアルバム側へ移管する必要はない。** この文書・ZIPにも実際の秘密値は含めない。

Vercelサーバー側の設定名：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY、BANK_SYNC_TOKEN、BANK_BALANCE_APPROVAL_PUBLIC_KEY、BANK_STATEMENT_START_ON=2026-10-01、BANK_STATEMENT_SYNC_ENABLED=true。

管理者秘密鍵はVercel、GitHub、ブラウザ、公開MCPに置かない。既存の非公開Cloud環境だけで利用する。管理者設定・ポリシー・ログは /workspace/private/futari-wallet-admin/ にあり、ZIPには含めない。別の環境でGitHubをcloneしただけでは、この実行環境や資格情報は移らない。必要時は管理者が安全な方法で移管する。

明細同期を一時停止する場合はサーバーのBANK_STATEMENT_SYNC_ENABLEDだけをfalseにする。開始日設定と保存データは維持し、表示・予算計算を消さない。残高同期の設定は変更しない。

## 閲覧・API連携の境界

ログイン画面、Auth0、OAuthは追加していない。利用者は2026-11-30に実明細の公開閲覧リスクを了承済み。アルバムのログインを通してリンクしても、お財布URLや公開APIが認証で保護されるわけではない。

既存の手入力API・予算APIは未認証で、第三者による閲覧・更新・削除リスクが未解決。銀行保存APIはトークンと管理者署名で保護する。銀行テーブルはRLS有効・一般ロールの直接読書き禁止だが、意図的に公開している参照API経由の閲覧は可能。

将来「アルバム画面内に残高カードを直接表示したい」場合は別の改修として扱う。

- GET /api/bank?mode=balance：口座残高・ME照会日。
- GET /api/bank-statements?month=YYYY-MM：対象月の全明細と取得状況。
- GET /api/budget?month=YYYY-MM：月間予算。
- GET /api/transactions：手入力明細。

参照APIは閲覧用で、MEからの即時取得ではない。更新ボタンも保存済み値の再読込。口座のリアルタイム残高とは表示しない。

クロスオリジンのCORS設定やiframe埋込の可否は未検証。ブラウザからの別オリジンfetch、iframe、独自の予算計算を当然に動くものとして実装しない。銀行データのキャッシュ・新しい公開範囲も確認する。今回の推奨は通常のリンクだけであり、銀行APIトークンやservice roleをアルバムのフロントへ渡さない。

## 担当者の確認手順

1. アルバムの正しいリポジトリ・公開先・利用者の希望する設置位置を確認。
2. アルバムのデザインに合わせて、お財布の本番URLへのリンクを追加。
3. スマートフォン幅でタップでき、リンク先に残高・予算・明細が表示され、元のアルバムへ戻れることを確認。
4. 写真表示・投稿・既存ログイン・思い出マップに影響がないことを確認。
5. 今の朝7時タスクや銀行保存設定を変更していないことを確認。

お財布自体をローカル起動する必要があれば、展開先でnpm ci、npm test、npm run dev。テストは35件成功済み。実DBへ向けずに起動すると既存家計簿APIは未設定エラーになるが、明細のテストは架空データと隔離したPostgreSQLを使う。本番の鍵・トークンをローカル用設定やGitへコピーしない。

## 引き継ぎ時に確認済み

本番の残高・明細保存、全期間の読戻し、同一データ再送時の変更0件、既存予算・設定・残高・手入力が実施前後で一致することを確認済み。Chromiumの375px幅で月切替・履歴・手動フォーム・予算表示を確認し、横はみ出し・スクリプトエラーなし。

MEの明細は振替を除外し、銀行の全履歴ではない。ME側更新日時は不明。取得時刻を銀行の更新時刻として表示しない。
