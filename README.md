# 復習ノート

iPhone・iPad対応の静的Webアプリです。

## ローカル確認

このフォルダーで `node preview.cjs` を実行し、表示されたURLを開きます。

## GitHub Pages

このフォルダーをGitリポジトリにし、GitHubの公開リポジトリの `main` にプッシュします。リポジトリの **Settings → Pages** で **Deploy from a branch**、`main`、`/(root)` を設定すると、その後はプッシュのたびに公開が更新されます。公開URLをiPhone・iPadのSafariで開き、共有メニューから「ホーム画面に追加」を選べます。

教材写真と学習履歴は使用したブラウザのIndexedDBに保存されます。iPhoneとiPadはそれぞれ独立した記録になります。ブラウザのデータ消去で記録が消えることがあります。
