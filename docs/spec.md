# MCP Build Lab 0.1.0 仕様

## 目的と範囲

1つの模擬ビルドを、MCPツール、タスク、業務イベントという3つの観点から扱う。対象はMCP `2026-07-28`。接続先は `http://127.0.0.1:3000/mcp`、通信方式はStreamable HTTP。各リクエストは独立し、同一プロセス内で状態を共有する。通常はJSON、PushはSSEで応答する。旧版の `initialize`、STDIO、Webhook、実際のビルド実行、外部サービス連携は対象外とする。

## ツールの契約

| ツール | 入力例 | 期待する結果 |
| --- | --- | --- |
| `get_build` | `{"buildId":"build-001"}` | `{"buildId":"build-001","project":"demo","outcome":"success"}` |
| `get_build` | `{"buildId":"build-missing"}` | `isError: true` と説明文 |
| `validate_pipeline` | `{"stages":["build","test","deploy"]}` | `{"valid":true,"reason":"OK"}` |
| `validate_pipeline` | `{"stages":["build","deploy"]}` | `{"valid":false,"reason":"TEST_REQUIRED_BEFORE_DEPLOY"}`。検証処理は正常 |
| `run_build` | `{"project":"demo","durationSeconds":10,"outcome":"success"}` | Tasksを宣言した場合はタスク、その他は完了後にビルド結果 |

成功時は `structuredContent` と、そのJSON文字列を含む `content` を返す。入力が不正な場合はツールエラー、未知のツール名はJSON-RPCエラー `-32602`。`validate_pipeline` は1〜12個の `build`、`test`、`deploy` を受け取り、テスト工程があり、かつデプロイ工程がある場合は初回デプロイより先にテストがあることを確認する。

`project` は英数字と `_`、`-` の1〜64文字。`durationSeconds` は1〜120の整数で既定値10。`outcome` は `success`（既定）または `failure`。入力はシミュレーション専用で、シェルコマンドやリポジトリURLとして解釈しない。

## Tasks

`server/discover` で `io.modelcontextprotocol/tasks` と `io.modelcontextprotocol/events` を宣言する。`run_build` はリクエストごとに `params._meta["io.modelcontextprotocol/clientCapabilities"].extensions` を確認する。Tasks対応の宣言がある場合に限り `resultType: "task"` と `taskId` を直ちに返す。宣言がない場合はビルドが終わってから通常のツール結果を返す。

| 操作 | 振る舞い |
| --- | --- |
| `tasks/get` | `resultType: "complete"`。進行状況は `status` で判定。完了時は `result` にツール結果を含む |
| `tasks/cancel` | 実行中ならタイマーを止めて `cancelled` に移行する。終了済みの状態は変えない。状態確認には再度 `tasks/get` を使う |
| `tasks/update` | 追加入力を求めるタスクがないため `-32602` を返す |

リクエストの処理とビルドの成否は別に判定する。模擬ビルドが失敗した場合も、結果を確定できればタスクは `completed` で、`result.isError` は `true`、`result.structuredContent.outcome` は `failure` になる。この実習では `input_required` やプロトコル上の `failed` を生成しない。

## Events

`events/list` で `build.completed` を公開する。購読時の `project` は任意で、省略時は全プロジェクトを対象にする。完了したビルドを保存した後に、成功・失敗を問わず1件発行する。キャンセル時と固定データの初期化時には発行しない。次は配信データの例。

```json
{
  "eventId": "5472137a-dc79-4d8d-8ede-534061895c8b",
  "name": "build.completed",
  "timestamp": "2026-12-20T05:00:00.000Z",
  "data": {
    "buildId": "build-7395e2b5-fba1-48cd-bc21-28908fbaf79a",
    "project": "demo",
    "outcome": "success"
  }
}
```

`taskId` は処理の追跡、`buildId` はビルドの照会、`eventId` は再配信時の重複判定に使う。購読側は `taskId` を知らなくてもよい。`build.completed` の発行はこのサーバーの仕様で、MCP Tasksに共通の自動通知ではない。

| 方式 | 動作 |
| --- | --- |
| Push | `events/stream` に対してSSEで `active`、`event`、`heartbeat` を配信。接続を閉じると解除。ハートビートは既定30秒、1〜30秒 |
| Poll | `events/poll` で前回の `cursor` 以降を取得。初回は空配列と現在位置。既定50件。`hasMore` が真の間は続きがある。通常の推奨間隔は1秒 |

初回はカーソル未指定または `null` とし、その時点以降を受け取る。再開時は同じ条件で保存済みのカーソルを渡す。全体で直近100件を保持し、保持範囲外、サーバー再起動などで復元できないときは `truncated: true` で欠落の可能性を示す。

`maxAgeMs` で再取得期間を制限できる。有効なカーソルから再開した場合、期間外のイベントはプロジェクトを問わず読み飛ばし、購読条件に合うイベントを読み飛ばした場合に限り `truncated: true` を返す。

## 保存と制約

ビルドとタスクは開始から15分で期限切れになる。固定の `build-001` は常に照会できる。保持上限は固定データを除く500件。イベント履歴の保持条件は独立しているため、古いイベントのビルドが照会できない場合がある。プロセス終了時にはすべての動的データが消える。認証、利用者ごとの分離、永続化、配信保証は提供しない。

## 参照仕様

[MCP Discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) ・ [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) ・ [Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) ・ [Tasks](https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks) ・ [Events / SEP-3415](https://modelcontextprotocol.io/seps/3415-events-extension)
