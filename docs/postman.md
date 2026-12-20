# Postmanで試すMCP Build Lab

PostmanデスクトップアプリとPostman CLIのうち、MCP `2026-07-28` と対象機能をサポートする版を使用してください。以下は公式ドキュメントに基づく手順です。サーバーを起動し、端末ごとに接続先を設定します。コマンドはbash、zsh向けです。

```sh
URL=http://127.0.0.1:3000/mcp
postman --version
postman mcp tools list --url "$URL"
```

## 1. Scripts & Tests

PostmanでMCPリクエストを作成し、Streamable HTTPのURLに `http://127.0.0.1:3000/mcp` を設定します。MCP protocol versionは自動選択または `2026-07-28` を指定します。

Scriptsの **After connect** に [after-connect.js](../postman/after-connect.js)、**After response** に [after-response.js](../postman/after-response.js) の内容を貼り付けます。Load capabilitiesで接続し、Toolsからツールを選んで引数を設定します。下記の3ケースを同じコレクションに別々のMCPリクエストとして保存し、それぞれで同じ2つのスクリプトを使います。

| 名前 | ツール | 引数 | 確認する違い |
| --- | --- | --- | --- |
| 01 Known build | `get_build` | `{"buildId":"build-001"}` | 照会成功。`outcome` は `success` |
| 02 Missing test stage | `validate_pipeline` | `{"stages":["build","deploy"]}` | 検証自体は成功。結果は `valid: false` |
| 03 Missing build | `get_build` | `{"buildId":"build-missing"}` | 照会できないため `isError: true` |

各リクエストをRunしてテスト結果を確認します。3ケース専用の期待値なので、ほかのツールや入力を試すときは別のリクエストを使ってください。2番の入力に `test` を追加して再実行すると、不合格を期待するテストが失敗します。挙動を確認したら元に戻します。

Collection Runnerで実行した後、コレクションの **Run → Functional → Postman CLI** で表示されるコマンドを確認します。クラウド上のコレクションをIDで実行する例は以下です。サインインが必要で、実行結果はPostmanに送信されます。

```sh
postman login
postman collection run '<コレクションID>'
```

このリポジトリには貼り付け用のスクリプトを収録しています。Postmanからエクスポートしたコレクションは含みません。`npm run test:postman` はCLIからサーバーを直接呼び出す疎通確認で、保存したスクリプトのテストは `postman collection run` で実行します。

## 2. Tasks

サーバーを起動したまま、手動で操作する余裕を持たせて30秒の模擬ビルドを開始します。

```sh
postman mcp tools call run_build --url "$URL" --arg project=demo --arg durationSeconds=30 --no-wait --json
```

出力の `taskId` を次の変数に設定します。`get` でその時点の状態、`watch` で終了時の結果を確認します。

```sh
TASK_ID='<出力されたtaskId>'
postman mcp tasks get "$TASK_ID" --url "$URL" --json
postman mcp tasks watch "$TASK_ID" --url "$URL" --json
```

キャンセルする場合は新しいビルドを開始し、新しいIDを使って完了前に次を実行します。

```sh
TASK_ID='<新しいtaskId>'
postman mcp tasks cancel "$TASK_ID" --url "$URL"
postman mcp tasks get "$TASK_ID" --url "$URL" --json
```

`status` が `cancelled` ならキャンセル済みです。ビルド失敗を試すには開始コマンドに `--arg outcome=failure` を追加します。タスクは `completed` ですが、ツールの `isError` が真になるので `watch` の終了コードは1です。Collection RunnerはTasks拡張を宣言しないため、タスクIDを取得する実習では `postman mcp tools call` を使います。

## 3. Events

別のクライアントが実行したビルドの完了を受信します。第2回のタスクIDは不要です。

アプリでは新規MCPリクエストで同じサーバーに接続し、**Load capabilities → Events → build.completed** を開きます。Pushを選んで `project` を `demo` に設定し、Subscribeを押します。CLIで試す場合は次を実行します。

```sh
postman mcp events list --url "$URL"
postman mcp events subscribe build.completed --url "$URL" --arg project=demo --delivery push --limit 1 --timeout 60000
```

購読が始まってから、別の端末で以下を実行します。最初のビルドは購読条件に一致しません。2件目だけが届きます。

```sh
npm run trigger -- other
npm run trigger -- demo
```

受信した `data.buildId` を使って、次のコマンドで同じビルドを照会できます。

```sh
postman mcp tools call get_build --url "$URL" --arg buildId='<受信したbuildId>'
```

同じ操作を `--delivery poll` でも試してください。Pushは接続中のストリームにサーバーが通知を送り、Pollはクライアントが前回の取得位置を使って新着を確認します。どちらも購読開始前のビルドは初回に配信しません。Webhookはこのサーバーでは提供しません。

## 参考資料

[Scripts & Tests](https://learning.postman.com/docs/use/send-requests/protocols/mcp-requests/scripts-and-tests) ・ [Collection run](https://learning.postman.com/docs/postman-cli/postman-cli-run-collection/) ・ [Tools](https://learning.postman.com/docs/postman-cli/postman-cli-mcp/postman-mcp-explore/) ・ [Tasks](https://learning.postman.com/docs/postman-cli/postman-cli-mcp/postman-mcp-tasks) ・ [Events](https://learning.postman.com/docs/postman-cli/postman-cli-mcp/postman-mcp-events)
