# MCP Build Lab

模擬ビルドを題材に、MCPサーバーのテスト、長時間処理の追跡、イベント購読を試せます。GitHub Actionsなどへの接続や、実際のビルドは行いません。

| 回 | 試すこと | 観察するもの |
| --- | --- | --- |
| [1. Scripts & Tests](docs/postman.md#1-scripts--tests) | ビルドの照会、パイプラインの検証 | ツール定義、正常な結果、業務上の不合格、ツールエラー |
| [2. Tasks](docs/postman.md#2-tasks) | ビルドを開始して追跡、キャンセル | 自分が開始した処理の `taskId` と最終結果 |
| [3. Events](docs/postman.md#3-events) | 別の端末からビルドを実行 | プロジェクトを指定して受け取る `build.completed` と `buildId` |

## 起動

Node.js 22以上とnpmを使います。外部パッケージのインストールは不要です。

```sh
git clone https://github.com/yokawasa/mcp-build-lab.git
cd mcp-build-lab
npm start
```

接続先は `http://127.0.0.1:3000/mcp` です。サーバーを起動したまま、同じディレクトリの別の端末で次を実行します。

```sh
npm run demo
```

固定データ `build-001` の照会後、約2秒の模擬ビルドを追跡します。タスクの結果、イベント、再照会したビルドの内容が一致すると正常終了します。Postmanを使う場合は[実習手順](docs/postman.md)に進んでください。

## コマンド

| コマンド | 内容 | 事前にサーバー起動 |
| --- | --- | --- |
| `npm test` | 一時ポートでHTTPテストとイベント履歴のテストを実行 | 不要 |
| `npm run demo` | Node.jsクライアントで3回の流れを確認 | 必要 |
| `npm run trigger` | 別のクライアントから `demo` のビルドを開始 | 必要 |
| `npm run test:postman` | インストール済みのPostman CLIでツール、タスク、イベント一覧を確認 | 必要 |

ポートを変える場合は、各端末で同じ環境変数 `PORT` を設定してください。Postmanの接続先も変更します。

## 対応範囲

MCP `2026-07-28` のStreamable HTTP、TasksとEventsの一部をNode.jsの標準機能で実装しています。処理の流れをコードで追えるよう、対象をこの実習に必要な機能に絞っています。詳しくは[サーバー仕様](docs/spec.md)を参照してください。

認証のないローカル学習用です。同じマシン上のクライアントはデータを共有します。外部に公開せず、架空のプロジェクト名を使用してください。再起動すると生成したデータは消えます。

[Apache License 2.0](LICENSE)
