#include "MainWindow.h"

#include <QCloseEvent>
#include <QDateTime>
#include <QDesktopServices>
#include <QFont>
#include <QGridLayout>
#include <QGroupBox>
#include <QHBoxLayout>
#include <QHostAddress>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QListWidget>
#include <QMessageBox>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QPlainTextEdit>
#include <QProcess>
#include <QPushButton>
#include <QProcessEnvironment>
#include <QScrollBar>
#include <QSplitter>
#include <QTcpServer>
#include <QTimer>
#include <QUrl>
#include <QVBoxLayout>
#include <QWidget>

#ifdef Q_OS_WIN
#include <qt_windows.h>
#endif

MainWindow::MainWindow(const QString& repoRoot, QWidget* parent)
  : QMainWindow(parent),
    m_repoRoot(repoRoot),
    m_backendProcess(new QProcess(this)),
    m_network(new QNetworkAccessManager(this)),
    m_pollTimer(new QTimer(this)) {
  setWindowTitle("Live Trigger Desk (Qt)");
  resize(1480, 960);
  setMinimumSize(1180, 760);

  buildUi();
  applyTheme();

  connect(m_startButton, &QPushButton::clicked, this, [this]() {
    sendJsonRequest("POST", "/api/start", "{}", [this](const QJsonObject&) {
      appendDesktopNote("Bot iniciado pelo app Qt.");
      refreshStatus();
    });
  });

  connect(m_stopButton, &QPushButton::clicked, this, [this]() {
    sendJsonRequest("POST", "/api/stop", "{}", [this](const QJsonObject&) {
      appendDesktopNote("Bot parado pelo app Qt.");
      refreshStatus();
    });
  });

  connect(m_openPanelButton, &QPushButton::clicked, this, [this]() {
    QDesktopServices::openUrl(QUrl(m_backendUrl));
  });

  connect(m_openAuthButton, &QPushButton::clicked, this, [this]() {
    if (!m_authUrl.isEmpty()) {
      QDesktopServices::openUrl(QUrl(m_authUrl));
    }
  });

  connect(m_resetAuthButton, &QPushButton::clicked, this, [this]() {
    sendJsonRequest("POST", "/api/oauth/reset", "{}", [this](const QJsonObject&) {
      m_authUrl.clear();
      m_openAuthButton->setEnabled(false);
      appendDesktopNote("Token OAuth removido. O proximo login sera solicitado novamente.");
    });
  });

  connect(m_reloadDevicesButton, &QPushButton::clicked, this, [this]() {
    refreshDevices();
  });

  connect(m_pollTimer, &QTimer::timeout, this, [this]() {
    refreshAll();
  });
  m_pollTimer->setInterval(1200);

  connect(m_backendProcess, &QProcess::readyReadStandardError, this, [this]() {
    const QString output = QString::fromUtf8(m_backendProcess->readAllStandardError()).trimmed();
    if (!output.isEmpty()) {
      appendDesktopNote(QString("[backend stderr] %1").arg(output));
    }
  });

  connect(m_backendProcess, &QProcess::readyReadStandardOutput, this, [this]() {
    const QString output = QString::fromUtf8(m_backendProcess->readAllStandardOutput()).trimmed();
    if (!output.isEmpty()) {
      appendDesktopNote(QString("[backend stdout] %1").arg(output));
    }
  });

  connect(
    m_backendProcess,
    qOverload<int, QProcess::ExitStatus>(&QProcess::finished),
    this,
    [this](int exitCode, QProcess::ExitStatus exitStatus) {
      m_backendReady = false;
      m_connectionLabel->setText(
        QString("Backend offline (code=%1, status=%2)")
          .arg(exitCode)
          .arg(exitStatus == QProcess::NormalExit ? "normal" : "crash"));
      appendDesktopNote("Backend Node encerrado.");
    });

  connect(m_backendProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
    Q_UNUSED(error);
    m_backendReady = false;
    m_connectionLabel->setText(
      QString("Falha ao iniciar backend: %1").arg(m_backendProcess->errorString()));
    appendDesktopNote(QString("Erro no backend: %1").arg(m_backendProcess->errorString()));
  });

  startBackend();
}

MainWindow::~MainWindow() {
  stopBackend();
}

void MainWindow::closeEvent(QCloseEvent* event) {
  stopBackend();
  QMainWindow::closeEvent(event);
}

void MainWindow::buildUi() {
  auto* central = new QWidget(this);
  auto* rootLayout = new QVBoxLayout(central);
  rootLayout->setContentsMargins(18, 18, 18, 18);
  rootLayout->setSpacing(14);

  auto* titleLabel = new QLabel("Live Trigger Desk");
  QFont titleFont;
  titleFont.setPointSize(22);
  titleFont.setBold(true);
  titleLabel->setFont(titleFont);

  auto* subtitleLabel = new QLabel(
    "Casca Qt6 nativa para o bot atual. O backend Node roda em segundo plano e o painel web completo ainda pode ser aberto quando necessario.");
  subtitleLabel->setWordWrap(true);

  auto* topButtonsLayout = new QHBoxLayout();
  topButtonsLayout->setSpacing(10);

  m_startButton = new QPushButton("Iniciar bot");
  m_stopButton = new QPushButton("Parar bot");
  m_openPanelButton = new QPushButton("Abrir painel web");
  m_openAuthButton = new QPushButton("Abrir login Google");
  m_resetAuthButton = new QPushButton("Trocar conta Google");
  m_reloadDevicesButton = new QPushButton("Atualizar dispositivos");

  m_openAuthButton->setEnabled(false);
  m_openPanelButton->setEnabled(false);
  m_resetAuthButton->setEnabled(false);
  m_startButton->setEnabled(false);
  m_stopButton->setEnabled(false);

  topButtonsLayout->addWidget(m_startButton);
  topButtonsLayout->addWidget(m_stopButton);
  topButtonsLayout->addStretch(1);
  topButtonsLayout->addWidget(m_openAuthButton);
  topButtonsLayout->addWidget(m_resetAuthButton);
  topButtonsLayout->addWidget(m_openPanelButton);

  auto* statusGroup = new QGroupBox("Status atual");
  auto* statusLayout = new QGridLayout(statusGroup);
  statusLayout->setHorizontalSpacing(14);
  statusLayout->setVerticalSpacing(10);

  auto makeValueLabel = []() {
    auto* label = new QLabel("-");
    label->setWordWrap(true);
    label->setTextInteractionFlags(Qt::TextSelectableByMouse);
    return label;
  };

  m_connectionLabel = makeValueLabel();
  m_statusLabel = makeValueLabel();
  m_sourceLabel = makeValueLabel();
  m_modeLabel = makeValueLabel();
  m_deviceLabel = makeValueLabel();
  m_modelLabel = makeValueLabel();
  m_rulesLabel = makeValueLabel();
  m_metricsLabel = makeValueLabel();

  const QList<QPair<QString, QLabel*>> rows = {
    {"Backend", m_connectionLabel},
    {"Bot", m_statusLabel},
    {"Fonte", m_sourceLabel},
    {"Modo", m_modeLabel},
    {"Dispositivo", m_deviceLabel},
    {"Modelo", m_modelLabel},
    {"Regras", m_rulesLabel},
    {"Metricas", m_metricsLabel},
  };

  for (int index = 0; index < rows.size(); ++index) {
    auto* keyLabel = new QLabel(rows[index].first + ":");
    keyLabel->setObjectName("keyLabel");
    statusLayout->addWidget(keyLabel, index, 0);
    statusLayout->addWidget(rows[index].second, index, 1);
  }

  auto* devicesGroup = new QGroupBox("Dispositivos de audio");
  auto* devicesLayout = new QVBoxLayout(devicesGroup);
  auto* devicesButtons = new QHBoxLayout();
  devicesButtons->addWidget(m_reloadDevicesButton);
  devicesButtons->addStretch(1);
  m_devicesList = new QListWidget();
  devicesLayout->addLayout(devicesButtons);
  devicesLayout->addWidget(m_devicesList);

  auto* transcriptsGroup = new QGroupBox("Transcricoes recentes");
  auto* transcriptsLayout = new QVBoxLayout(transcriptsGroup);
  m_transcriptsList = new QListWidget();
  transcriptsLayout->addWidget(m_transcriptsList);

  auto* logsGroup = new QGroupBox("Logs");
  auto* logsLayout = new QVBoxLayout(logsGroup);
  m_logsView = new QPlainTextEdit();
  m_logsView->setReadOnly(true);
  logsLayout->addWidget(m_logsView);

  auto* leftPane = new QWidget();
  auto* leftLayout = new QVBoxLayout(leftPane);
  leftLayout->setContentsMargins(0, 0, 0, 0);
  leftLayout->setSpacing(12);
  leftLayout->addWidget(statusGroup);
  leftLayout->addWidget(devicesGroup, 1);

  auto* rightPane = new QWidget();
  auto* rightLayout = new QVBoxLayout(rightPane);
  rightLayout->setContentsMargins(0, 0, 0, 0);
  rightLayout->setSpacing(12);
  rightLayout->addWidget(transcriptsGroup, 1);
  rightLayout->addWidget(logsGroup, 2);

  auto* splitter = new QSplitter();
  splitter->addWidget(leftPane);
  splitter->addWidget(rightPane);
  splitter->setStretchFactor(0, 0);
  splitter->setStretchFactor(1, 1);

  rootLayout->addWidget(titleLabel);
  rootLayout->addWidget(subtitleLabel);
  rootLayout->addLayout(topButtonsLayout);
  rootLayout->addWidget(splitter, 1);

  setCentralWidget(central);
}

void MainWindow::applyTheme() {
  setStyleSheet(R"(
    QWidget {
      background: #0a1220;
      color: #edf4ff;
      font-size: 13px;
    }
    QMainWindow {
      background: #08111f;
    }
    QGroupBox {
      border: 1px solid rgba(123, 181, 255, 0.18);
      border-radius: 12px;
      margin-top: 10px;
      padding-top: 14px;
      font-weight: 600;
      background: #0d1a30;
    }
    QGroupBox::title {
      subcontrol-origin: margin;
      left: 12px;
      padding: 0 6px;
    }
    QLabel#keyLabel {
      color: #9eb6d4;
      font-weight: 600;
    }
    QPushButton {
      background: #133052;
      border: 1px solid #28598f;
      border-radius: 9px;
      padding: 8px 14px;
      min-height: 18px;
    }
    QPushButton:hover {
      background: #18406e;
    }
    QPushButton:disabled {
      color: #7590af;
      background: #0f223c;
      border-color: #1a3557;
    }
    QListWidget, QPlainTextEdit {
      background: #091221;
      border: 1px solid #173456;
      border-radius: 10px;
      padding: 6px;
    }
  )");
}

void MainWindow::startBackend() {
  m_backendPort = reserveFreePort();
  m_backendUrl = QString("http://127.0.0.1:%1").arg(m_backendPort);

  m_backendProcess->setWorkingDirectory(m_repoRoot);
  QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
  env.insert("BOT_APP_PORT", QString::number(m_backendPort));
  m_backendProcess->setProcessEnvironment(env);

#ifdef Q_OS_WIN
  m_backendProcess->setCreateProcessArgumentsModifier(
    [](QProcess::CreateProcessArguments* args) {
      args->flags |= CREATE_NO_WINDOW;
      if (args->startupInfo) {
        args->startupInfo->dwFlags |= STARTF_USESHOWWINDOW;
        args->startupInfo->wShowWindow = SW_HIDE;
      }
    });
#endif

  m_backendProcess->start(
    "node",
    {
      "src/app-server.js",
    });

  if (!m_backendProcess->waitForStarted(2500)) {
    QMessageBox::critical(
      this,
      "Falha ao iniciar backend",
      QString("Nao foi possivel iniciar o backend Node.\n\n%1")
        .arg(m_backendProcess->errorString()));
    return;
  }

  m_connectionLabel->setText(
    QString("Iniciando backend em %1").arg(m_backendUrl));
  appendDesktopNote(QString("Backend Node iniciado em %1").arg(m_backendUrl));
  refreshDevices();
  refreshAll();
  m_pollTimer->start();
}

void MainWindow::stopBackend() {
  if (m_pollTimer->isActive()) {
    m_pollTimer->stop();
  }

  if (m_backendProcess->state() == QProcess::NotRunning) {
    return;
  }

  m_backendProcess->terminate();
  if (!m_backendProcess->waitForFinished(2000)) {
    m_backendProcess->kill();
    m_backendProcess->waitForFinished(1500);
  }
}

void MainWindow::refreshAll() {
  refreshStatus();
  refreshLogs();
  refreshTranscripts();
}

void MainWindow::refreshStatus() {
  sendJsonRequest("GET", "/api/status", QByteArray(), [this](const QJsonObject& payload) {
    updateStatusFromPayload(payload);
  }, true);
}

void MainWindow::refreshLogs() {
  sendJsonRequest("GET", "/api/logs", QByteArray(), [this](const QJsonObject& payload) {
    const QJsonArray logs = payload.value("logs").toArray();
    QStringList lines;
    lines.reserve(logs.size());

    for (const QJsonValue& item : logs) {
      const QJsonObject entry = item.toObject();
      lines.append(
        QString("%1 [%2] %3")
          .arg(entry.value("timestamp").toString(),
               entry.value("level").toString(),
               entry.value("message").toString()));
    }

    m_logsView->setPlainText(lines.join("\n"));
    m_logsView->verticalScrollBar()->setValue(
      m_logsView->verticalScrollBar()->maximum());
  }, true);
}

void MainWindow::refreshTranscripts() {
  sendJsonRequest("GET", "/api/transcripts", QByteArray(), [this](const QJsonObject& payload) {
    const QJsonArray transcripts = payload.value("transcripts").toArray();
    m_transcriptsList->clear();

    for (const QJsonValue& item : transcripts) {
      const QJsonObject entry = item.toObject();
      m_transcriptsList->addItem(
        QString("[%1] %2")
          .arg(entry.value("source").toString(),
               entry.value("text").toString()));
    }
  }, true);
}

void MainWindow::refreshDevices() {
  sendJsonRequest("GET", "/api/audio-devices", QByteArray(), [this](const QJsonObject& payload) {
    const QJsonArray devices = payload.value("devices").toArray();
    m_devicesList->clear();

    for (const QJsonValue& item : devices) {
      const QJsonObject entry = item.toObject();
      m_devicesList->addItem(entry.value("label").toString());
    }
  }, true);
}

void MainWindow::updateStatusFromPayload(const QJsonObject& payload) {
  const QJsonObject status = payload.value("status").toObject();
  const QJsonObject summary = status.value("configSummary").toObject();
  const QJsonObject metrics = status.value("metrics").toObject();

  m_backendReady = true;
  m_connectionLabel->setText(QString("Online em %1").arg(m_backendUrl));
  m_statusLabel->setText(formatStatusText(status.value("status").toString()));
  m_sourceLabel->setText(summary.value("source").toString("-"));
  m_modeLabel->setText(
    summary.value("dryRun").toBool(false) ? "Dry-run" : "Enviando no chat");
  m_deviceLabel->setText(summary.value("audioDeviceName").toString("-"));
  m_modelLabel->setText(summary.value("whisperModelPath").toString("-"));
  m_rulesLabel->setText(QString::number(summary.value("rulesCount").toInt(0)));
  m_metricsLabel->setText(
    QString("transcricoes=%1 | gatilhos=%2 | silencios=%3")
      .arg(metrics.value("transcripts").toInt(0))
      .arg(metrics.value("triggers").toInt(0))
      .arg(metrics.value("skippedSilentChunks").toInt(0)));

  m_authUrl = payload.value("authUrl").toString();
  m_openAuthButton->setEnabled(!m_authUrl.isEmpty());
  m_openPanelButton->setEnabled(true);
  m_resetAuthButton->setEnabled(true);
  m_startButton->setEnabled(status.value("status").toString() != "running" &&
                            status.value("status").toString() != "starting");
  m_stopButton->setEnabled(status.value("status").toString() == "running");
}

void MainWindow::appendDesktopNote(const QString& message) {
  QString previous = m_logsView->toPlainText();
  if (!previous.isEmpty()) {
    previous.append('\n');
  }
  previous.append(
    QString("%1 [desktop] %2")
      .arg(QDateTime::currentDateTime().toString(Qt::ISODate), message));
  m_logsView->setPlainText(previous);
  m_logsView->verticalScrollBar()->setValue(
    m_logsView->verticalScrollBar()->maximum());
}

quint16 MainWindow::reserveFreePort() const {
  QTcpServer server;
  if (!server.listen(QHostAddress::LocalHost, 0)) {
    return 3030;
  }

  const quint16 port = server.serverPort();
  server.close();
  return port;
}

QString MainWindow::formatStatusText(const QString& status) const {
  if (status == "running") {
    return "Rodando";
  }
  if (status == "starting") {
    return "Iniciando";
  }
  if (status == "error") {
    return "Erro";
  }
  return "Parado";
}

void MainWindow::sendJsonRequest(
  const QString& method,
  const QString& path,
  const QByteArray& body,
  const std::function<void(const QJsonObject&)>& onSuccess,
  bool quiet) {
  const QUrl url(m_backendUrl + path);
  QNetworkRequest request(url);
  request.setHeader(QNetworkRequest::ContentTypeHeader, "application/json");

  QNetworkReply* reply = nullptr;

  if (method == "GET") {
    reply = m_network->get(request);
  } else if (method == "POST") {
    reply = m_network->post(request, body);
  } else if (method == "PUT") {
    reply = m_network->put(request, body);
  } else {
    reply = m_network->sendCustomRequest(request, method.toUtf8(), body);
  }

  connect(reply, &QNetworkReply::finished, this, [this, reply, onSuccess, quiet]() {
    const QByteArray raw = reply->readAll();

    if (reply->error() != QNetworkReply::NoError) {
      if (!quiet) {
        QMessageBox::warning(
          this,
          "Falha de comunicacao",
          QString("Nao foi possivel falar com o backend.\n\n%1")
            .arg(reply->errorString()));
      }
      reply->deleteLater();
      return;
    }

    const QJsonDocument document = QJsonDocument::fromJson(raw);
    if (!document.isObject()) {
      if (!quiet) {
        QMessageBox::warning(
          this,
          "Resposta invalida",
          "O backend retornou um JSON inesperado.");
      }
      reply->deleteLater();
      return;
    }

    onSuccess(document.object());
    reply->deleteLater();
  });
}
