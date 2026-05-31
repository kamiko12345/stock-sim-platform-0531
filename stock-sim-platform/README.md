# A 股模拟交易台

这是一个可部署到公网的 A 股模拟交易小程序。前端是静态页面，后端负责代理真实 A 股行情接口并避免浏览器跨域/编码问题。

## 本地运行

```bash
npm start
```

默认地址：

```text
http://localhost:4173
```

## 公网部署

这个项目需要一个 Node.js Web Service，不能只放到纯静态托管，因为 `/api/quote` 要由后端代理行情源。

### 方式一：Render / Railway / Fly / Zeabur 一类平台

1. 把 `outputs/stock-sim-platform` 这个目录上传到 GitHub 仓库。
2. 在平台里新建 Web Service，选择这个仓库。
3. 运行环境选 Node.js。
4. Start Command 填：

```bash
npm start
```

5. 环境变量：

```text
HOST=0.0.0.0
NODE_ENV=production
```

部署完成后，平台会给你一个 HTTPS 网址。手机直接打开这个网址即可，不需要电脑开着，也不需要同一个局域网。

### 方式二：Docker 部署到 VPS

```bash
docker build -t a-share-stock-simulator .
docker run -d --name stock-sim -p 4173:4173 a-share-stock-simulator
```

然后用 Nginx/Caddy 把域名反向代理到 `127.0.0.1:4173`，并开启 HTTPS。

## 手机使用

部署到 HTTPS 后，手机浏览器打开公网地址即可。iPhone Safari 或 Android Chrome 都可以添加到主屏幕，项目已包含 PWA manifest。

## Qlib 量化模型

模拟程序已经接入模型信号文件：

```text
qlib/signals/latest.json
```

后端接口：

```text
/api/signals
```

前端会读取这个接口，并在自选行情表里显示模型给出的 `BUY`、`HOLD`、`SELL` 信号。

### 训练并导出信号

建议使用 Python 3.10 或 3.11 创建单独环境：

```bash
python3.11 -m venv .venv-qlib
source .venv-qlib/bin/activate
pip install -r qlib/requirements-qlib.txt
```

准备 Qlib 中国市场数据到：

```text
~/.qlib/qlib_data/cn_data
```

然后在项目根目录运行：

```bash
python qlib/scripts/qlib_train_export.py \
  --provider-uri ~/.qlib/qlib_data/cn_data \
  --output qlib/signals/latest.json
```

导出完成后，刷新网页即可看到新的模型信号。云部署时可以用定时任务每天收盘后运行这个脚本，并把生成的 `latest.json` 放到同一路径。

项目里也放了一个 Qlib 配置参考：

```text
qlib/workflow_config_lightgbm_alpha158.yaml
```

它基于 Qlib 官方常见的 `LightGBM + Alpha158 + csi300` 工作流。正式使用前建议先做回测、样本外评估和交易成本评估。

## 量化策略中心

前端已经内置一个策略评分层，会把实时行情和 Qlib 模型信号合成为模拟交易建议。

当前策略包括：

- Qlib 模型因子：读取 `BUY`、`HOLD`、`SELL` 和置信度。
- 日内动量：涨跌幅超过阈值时识别强势或弱势。
- 均值回归：下跌并接近日内低点时给出反弹观察信号。
- 突破/跌破：接近日内高点或低点时识别趋势延续或风险。
- 流动性过滤：成交额充足时轻微加分。
- 波动风控：振幅过大时降低策略评分。
- 持仓风控：已有持仓遇到负向信号时提示减仓。

页面里可以自定义：

- 策略风格：均衡、进攻、防守。
- 动量阈值。
- 回撤阈值。

这些设置保存在浏览器 `localStorage`，刷新后会保留。

## 重要说明

- 当前账户、持仓、自选股仍存储在浏览器本地 `localStorage`。
- 这意味着手机和电脑不是同一个账户数据。
- 如果要多设备同步，需要增加用户登录和数据库。
- 当前行情源适合模拟交易和学习用途；正式商业使用应接入有授权的行情供应商或券商接口。
- 当前模型信号只作为模拟交易辅助，不构成投资建议。
