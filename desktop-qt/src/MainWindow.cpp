#include "MainWindow.h"

#include <QAbstractItemView>
#include <QAbstractSpinBox>
#include <QApplication>
#include <QCheckBox>
#include <QCloseEvent>
#include <QComboBox>
#include <QDateTime>
#include <QDesktopServices>
#include <QDoubleSpinBox>
#include <QFont>
#include <QFormLayout>
#include <QFrame>
#include <QGridLayout>
#include <QGroupBox>
#include <QHeaderView>
#include <QHBoxLayout>
#include <QHostAddress>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QLayout>
#include <QLineEdit>
#include <QListWidget>
#include <QMessageBox>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QPlainTextEdit>
#include <QProcess>
#include <QPushButton>
#include <QProcessEnvironment>
#include <QRegularExpression>
#include <QScrollArea>
#include <QScrollBar>
#include <QSpinBox>
#include <QSplitter>
#include <QStyle>
#include <QTabWidget>
#include <QTableWidget>
#include <QTableWidgetItem>
#include <QTcpServer>
#include <QTimer>
#include <QUrl>
#include <QVariant>
#include <QVBoxLayout>
#include <QToolButton>
#include <QWidget>

#ifdef Q_OS_WIN
#include <qt_windows.h>
#endif

namespace {

QComboBox* createSelect(
  const std::initializer_list<QPair<QString, QVariant>>& options,
  bool editable = false) {
  auto* combo = new QComboBox();
  combo->setEditable(editable);
  for (const auto& option : options) {
    combo->addItem(option.first, option.second);
  }
  return combo;
}

QSpinBox* createSpinBox(int minimum, int maximum, int step = 1) {
  auto* spinBox = new QSpinBox();
  spinBox->setRange(minimum, maximum);
  spinBox->setSingleStep(step);
  spinBox->setButtonSymbols(QAbstractSpinBox::UpDownArrows);
  return spinBox;
}

QDoubleSpinBox* createDoubleSpinBox(
  double minimum,
  double maximum,
  double step,
  int decimals) {
  auto* spinBox = new QDoubleSpinBox();
  spinBox->setRange(minimum, maximum);
  spinBox->setSingleStep(step);
  spinBox->setDecimals(decimals);
  spinBox->setButtonSymbols(QAbstractSpinBox::UpDownArrows);
  return spinBox;
}

QWidget* createInfoLabel(const QString& title, const QString& tooltip) {
  auto* host = new QWidget();
  auto* layout = new QHBoxLayout(host);
  layout->setContentsMargins(0, 0, 0, 0);
  layout->setSpacing(6);

  auto* label = new QLabel(title);
  label->setObjectName("fieldLabel");
  label->setToolTip(tooltip);
  label->setTextInteractionFlags(Qt::TextSelectableByMouse);

  auto* infoButton = new QToolButton();
  infoButton->setObjectName("infoButton");
  infoButton->setAutoRaise(true);
  infoButton->setIcon(QApplication::style()->standardIcon(QStyle::SP_MessageBoxInformation));
  infoButton->setIconSize(QSize(14, 14));
  infoButton->setFixedSize(18, 18);
  infoButton->setToolTip(tooltip);
  infoButton->setFocusPolicy(Qt::NoFocus);

  layout->addWidget(label);
  layout->addWidget(infoButton);
  layout->addStretch(1);

  return host;
}

void setComboValue(QComboBox* combo, const QString& value) {
  const int byData = combo->findData(value);
  if (byData >= 0) {
    combo->setCurrentIndex(byData);
    return;
  }

  const int byText = combo->findText(value);
  if (byText >= 0) {
    combo->setCurrentIndex(byText);
    return;
  }

  if (combo->isEditable()) {
    combo->setEditText(value);
  }
}

QString comboValue(QComboBox* combo) {
  const QVariant data = combo->currentData();
  return data.isValid() ? data.toString() : combo->currentText();
}

QString tableItemText(const QTableWidget* table, int row, int column) {
  const auto* item = table->item(row, column);
  return item ? item->text() : QString();
}

QStringList splitTriggers(const QString& value) {
  QStringList triggers;
  for (const QString& item : value.split(QRegularExpression("[\\n,]+"))) {
    const QString trimmed = item.trimmed();
    if (!trimmed.isEmpty()) {
      triggers.append(trimmed);
    }
  }
  return triggers;
}

bool isSecondsUiSetting(const QString& key) {
  return key == "globalCooldownMs" || key == "messageDedupeMs";
}

int millisecondsToUiSeconds(const QJsonValue& value) {
  return static_cast<int>((value.toDouble() / 1000.0) + 0.5);
}

QString millisecondsToSecondsText(int milliseconds) {
  QString value = QString::number(milliseconds / 1000.0, 'f', 3);
  while (value.endsWith('0')) {
    value.chop(1);
  }
  if (value.endsWith('.')) {
    value.chop(1);
  }
  return value;
}

void refreshStyle(QWidget* widget) {
  if (!widget) {
    return;
  }

  widget->style()->unpolish(widget);
  widget->style()->polish(widget);
  widget->update();
}

void prepareGroupLayout(QLayout* layout) {
  if (!layout) {
    return;
  }

  layout->setContentsMargins(18, 12, 18, 18);
  layout->setSpacing(12);
}

} // namespace

MainWindow::MainWindow(const QString& repoRoot, QWidget* parent)
  : QMainWindow(parent),
    m_repoRoot(repoRoot),
    m_backendProcess(new QProcess(this)),
    m_network(new QNetworkAccessManager(this)),
    m_pollTimer(new QTimer(this)) {
  setWindowTitle("Live Trigger Desk (Qt)");
  resize(1540, 980);
  setMinimumSize(1220, 800);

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
      if (m_authCard) {
        m_authCard->setVisible(false);
      }
      if (m_authCardButton) {
        m_authCardButton->setEnabled(false);
      }
      appendDesktopNote("Token OAuth removido. O proximo login sera solicitado novamente.");
    });
  });

  connect(m_reloadDevicesButton, &QPushButton::clicked, this, [this]() {
    refreshDevices(false);
  });

  connect(m_refreshConfigButton, &QPushButton::clicked, this, [this]() {
    refreshConfig(false);
  });

  connect(m_saveConfigButton, &QPushButton::clicked, this, [this]() {
    QJsonObject payload;
    payload.insert("settings", collectSettingsObject());
    payload.insert("rules", collectRulesArray());

    sendJsonRequest(
      "PUT",
      "/api/config",
      QJsonDocument(payload).toJson(QJsonDocument::Compact),
      [this](const QJsonObject& response) {
        const QJsonObject config = response.value("config").toObject();
        updateConfigFromPayload(config);

        const bool restartRequired = response.value("restartRequired").toBool(false);
        appendDesktopNote(
          restartRequired
            ? "Configuracao salva. Reinicie o bot para aplicar as alteracoes em execucao."
            : "Configuracao salva com sucesso.");

        if (restartRequired) {
          QMessageBox::information(
            this,
            "Configuracao salva",
            "As alteracoes foram salvas. Como o bot esta rodando, reinicie-o para aplicar tudo.");
        }

        refreshStatus();
      });
  });

  connect(m_addRuleButton, &QPushButton::clicked, this, [this]() {
    addRuleRow();
  });

  connect(m_removeRuleButton, &QPushButton::clicked, this, [this]() {
    const auto rows = m_rulesTable->selectionModel()->selectedRows();
    for (int index = rows.size() - 1; index >= 0; --index) {
      m_rulesTable->removeRow(rows[index].row());
    }
  });

  connect(m_devicesList, &QListWidget::itemActivated, this, [this](QListWidgetItem* item) {
    if (item && m_audioDevicePicker) {
      m_audioDevicePicker->setCurrentText(item->text());
      if (m_tabs) {
        m_tabs->setCurrentIndex(1);
      }
      appendDesktopNote(
        QString("Dispositivo aplicado ao formulario: %1").arg(item->text()));
    }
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
  central->setObjectName("appRoot");
  auto* rootLayout = new QVBoxLayout(central);
  rootLayout->setContentsMargins(26, 24, 26, 24);
  rootLayout->setSpacing(18);

  auto* heroCard = new QFrame();
  heroCard->setObjectName("heroCard");
  auto* heroLayout = new QHBoxLayout(heroCard);
  heroLayout->setContentsMargins(28, 24, 28, 24);
  heroLayout->setSpacing(24);

  auto* heroText = new QWidget();
  auto* heroTextLayout = new QVBoxLayout(heroText);
  heroTextLayout->setContentsMargins(0, 0, 0, 0);
  heroTextLayout->setSpacing(8);

  auto* eyebrowLabel = new QLabel("PAINEL LOCAL");
  eyebrowLabel->setObjectName("eyebrowLabel");

  auto* titleLabel = new QLabel("Live Trigger Desk");
  titleLabel->setObjectName("heroTitle");
  QFont titleFont;
  titleFont.setPointSize(34);
  titleFont.setBold(true);
  titleLabel->setFont(titleFont);

  auto* subtitleLabel = new QLabel(
    "Controle o bot da live sem terminal: inicie, acompanhe a transcricao, ajuste regras e gerencie o login do YouTube em um so lugar.");
  subtitleLabel->setObjectName("heroCopy");
  subtitleLabel->setWordWrap(true);

  heroTextLayout->addWidget(eyebrowLabel);
  heroTextLayout->addWidget(titleLabel);
  heroTextLayout->addWidget(subtitleLabel);

  auto* topButtonsLayout = new QHBoxLayout();
  topButtonsLayout->setSpacing(10);

  m_startButton = new QPushButton("Iniciar bot");
  m_stopButton = new QPushButton("Parar bot");
  m_openPanelButton = new QPushButton("Abrir painel web");
  m_openAuthButton = new QPushButton("Abrir login Google");
  m_resetAuthButton = new QPushButton("Trocar conta Google");

  m_openAuthButton->setEnabled(false);
  m_openPanelButton->setEnabled(false);
  m_resetAuthButton->setEnabled(false);
  m_startButton->setEnabled(false);
  m_stopButton->setEnabled(false);

  m_startButton->setObjectName("primaryButton");
  m_stopButton->setObjectName("secondaryButton");
  m_openPanelButton->setObjectName("secondaryButton");
  m_openAuthButton->setObjectName("ghostButton");
  m_resetAuthButton->setObjectName("secondaryButton");

  topButtonsLayout->addWidget(m_startButton);
  topButtonsLayout->addWidget(m_stopButton);
  topButtonsLayout->addWidget(m_openAuthButton);
  topButtonsLayout->addWidget(m_resetAuthButton);
  topButtonsLayout->addWidget(m_openPanelButton);
  topButtonsLayout->setAlignment(Qt::AlignTop | Qt::AlignRight);

  heroLayout->addWidget(heroText, 1);
  heroLayout->addLayout(topButtonsLayout);

  m_tabs = new QTabWidget();
  buildMonitorTab(m_tabs);
  buildConfigTab(m_tabs);

  rootLayout->addWidget(heroCard);
  rootLayout->addWidget(m_tabs, 1);

  setCentralWidget(central);
}

void MainWindow::buildMonitorTab(QTabWidget* tabs) {
  auto* tab = new QWidget();
  auto* rootLayout = new QVBoxLayout(tab);
  rootLayout->setContentsMargins(0, 0, 0, 0);

  auto* statusGroup = new QGroupBox("Status atual");
  auto* statusLayout = new QGridLayout(statusGroup);
  prepareGroupLayout(statusLayout);
  statusLayout->setHorizontalSpacing(10);
  statusLayout->setVerticalSpacing(10);
  statusLayout->setColumnStretch(0, 0);
  statusLayout->setColumnStretch(1, 1);

  auto makeValueLabel = []() {
    auto* label = new QLabel("-");
    label->setObjectName("statusValueBadge");
    label->setMinimumHeight(34);
    label->setAlignment(Qt::AlignLeft | Qt::AlignVCenter);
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

  m_statusBadgeLabel = new QLabel("Parado");
  m_statusBadgeLabel->setObjectName("statusPill");
  m_statusBadgeLabel->setProperty("state", "stopped");
  m_statusBadgeLabel->setAlignment(Qt::AlignCenter);
  m_statusBadgeLabel->setMinimumHeight(30);
  m_statusBadgeLabel->setMinimumWidth(92);
  statusLayout->addWidget(m_statusBadgeLabel, 0, 0, 1, 2, Qt::AlignLeft);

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
    auto* keyLabel = new QLabel(rows[index].first);
    keyLabel->setObjectName("statusKeyBadge");
    keyLabel->setMinimumHeight(34);
    keyLabel->setMinimumWidth(118);
    keyLabel->setAlignment(Qt::AlignLeft | Qt::AlignVCenter);

    statusLayout->addWidget(keyLabel, index + 1, 0);
    statusLayout->addWidget(rows[index].second, index + 1, 1);
  }
  statusLayout->setRowStretch(rows.size() + 1, 1);

  m_reloadDevicesButton = new QPushButton("Atualizar dispositivos");

  m_authCard = new QFrame();
  m_authCard->setObjectName("authCard");
  auto* authLayout = new QVBoxLayout(m_authCard);
  authLayout->setContentsMargins(18, 16, 18, 16);
  authLayout->setSpacing(10);
  auto* authTitle = new QLabel("Autorizacao pendente");
  authTitle->setObjectName("cardTitle");
  auto* authCopy = new QLabel(
    "O Google pediu login para liberar o acesso ao chat da live.");
  authCopy->setObjectName("mutedPlainLabel");
  authCopy->setWordWrap(true);
  m_authCardButton = new QPushButton("Abrir login Google");
  m_authCardButton->setObjectName("primaryButton");
  m_authCardButton->setEnabled(false);
  authLayout->addWidget(authTitle);
  authLayout->addWidget(authCopy);
  authLayout->addWidget(m_authCardButton);
  m_authCard->setVisible(false);

  connect(m_authCardButton, &QPushButton::clicked, this, [this]() {
    if (!m_authUrl.isEmpty()) {
      QDesktopServices::openUrl(QUrl(m_authUrl));
    }
  });

  auto* devicesGroup = new QGroupBox("Dispositivos de audio");
  auto* devicesLayout = new QVBoxLayout(devicesGroup);
  prepareGroupLayout(devicesLayout);
  auto* devicesHint = new QLabel(
    "Dica: clique duas vezes em um dispositivo para copiar para a configuracao.");
  devicesHint->setWordWrap(true);
  devicesHint->setObjectName("mutedLabel");
  m_devicesList = new QListWidget();
  devicesLayout->addWidget(devicesHint);
  devicesLayout->addWidget(m_reloadDevicesButton);
  devicesLayout->addWidget(m_devicesList, 1);

  auto* transcriptsGroup = new QGroupBox("Transcricoes recentes");
  auto* transcriptsLayout = new QVBoxLayout(transcriptsGroup);
  prepareGroupLayout(transcriptsLayout);
  m_transcriptsList = new QListWidget();
  transcriptsLayout->addWidget(m_transcriptsList);

  auto* logsGroup = new QGroupBox("Logs");
  auto* logsLayout = new QVBoxLayout(logsGroup);
  prepareGroupLayout(logsLayout);
  m_logsView = new QPlainTextEdit();
  m_logsView->setReadOnly(true);
  logsLayout->addWidget(m_logsView);

  auto* leftPane = new QWidget();
  auto* leftLayout = new QVBoxLayout(leftPane);
  leftLayout->setContentsMargins(0, 0, 0, 0);
  leftLayout->setSpacing(12);
  leftLayout->addWidget(statusGroup);
  leftLayout->addWidget(m_authCard);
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

  rootLayout->addWidget(splitter, 1);
  tabs->addTab(tab, "Monitor");
}

void MainWindow::buildConfigTab(QTabWidget* tabs) {
  auto* tab = new QWidget();
  auto* rootLayout = new QHBoxLayout(tab);
  rootLayout->setContentsMargins(0, 0, 0, 0);
  rootLayout->setSpacing(12);

  auto* leftScroll = new QScrollArea();
  leftScroll->setWidgetResizable(true);

  auto* settingsHost = new QWidget();
  auto* settingsLayout = new QVBoxLayout(settingsHost);
  settingsLayout->setContentsMargins(0, 0, 0, 0);
  settingsLayout->setSpacing(12);

  auto* configHeader = new QGroupBox("Configuracao principal");
  auto* configHeaderLayout = new QVBoxLayout(configHeader);
  prepareGroupLayout(configHeaderLayout);
  auto* configDescription = new QLabel(
    "Esses campos continuam sendo salvos nos mesmos arquivos do bot atual. Para ajustes muito especificos, o painel web ainda fica disponivel.");
  configDescription->setWordWrap(true);
  configDescription->setObjectName("mutedLabel");
  auto* configButtons = new QHBoxLayout();
  m_refreshConfigButton = new QPushButton("Recarregar config");
  m_saveConfigButton = new QPushButton("Salvar config");
  m_refreshConfigButton->setEnabled(false);
  m_saveConfigButton->setEnabled(false);
  configButtons->addWidget(m_refreshConfigButton);
  configButtons->addWidget(m_saveConfigButton);
  configButtons->addStretch(1);
  m_conditionalNoticeLabel = new QLabel();
  m_conditionalNoticeLabel->setObjectName("noticeLabel");
  m_conditionalNoticeLabel->setWordWrap(true);
  configHeaderLayout->addWidget(configDescription);
  configHeaderLayout->addLayout(configButtons);
  configHeaderLayout->addWidget(m_conditionalNoticeLabel);
  settingsLayout->addWidget(configHeader);

  auto registerField = [this](const QString& key, QWidget* widget) {
    m_settingFields.insert(key, widget);
  };

  auto* engineGroup = new QGroupBox("Motor e comportamento");
  auto* engineForm = new QFormLayout(engineGroup);
  prepareGroupLayout(engineForm);
  engineForm->setFieldGrowthPolicy(QFormLayout::ExpandingFieldsGrow);

  auto* transcriptSource = createSelect({
    {"Whisper Local", "ffmpeg-whispercpp"},
    {"Whisper Local Baixa Latencia", "ffmpeg-whispercpp-live"},
    {"Teste por texto", "stdin"},
    {"OpenAI", "ffmpeg-openai"},
  });
  auto* dryRun = new QCheckBox("Nao enviar, so simular");
  auto* verbose = new QCheckBox("Ativar logs detalhados");
  auto* commandPrefixes = new QLineEdit();
  auto* globalCooldownMs = createSpinBox(0, 86400, 1);
  auto* messageDedupeMs = createSpinBox(0, 86400, 1);
  auto* allowMultipleMatches = new QCheckBox("Permitir mais de um gatilho por chunk");
  auto* transcriptHistorySize = createSpinBox(1, 30);

  registerField("transcriptSource", transcriptSource);
  registerField("dryRun", dryRun);
  registerField("verbose", verbose);
  registerField("commandPrefixes", commandPrefixes);
  registerField("globalCooldownMs", globalCooldownMs);
  registerField("messageDedupeMs", messageDedupeMs);
  registerField("allowMultipleMatches", allowMultipleMatches);
  registerField("transcriptHistorySize", transcriptHistorySize);

  connect(transcriptSource, qOverload<int>(&QComboBox::currentIndexChanged), this, [this]() {
    updateConditionalFields();
  });

  engineForm->addRow(
    createInfoLabel(
      "Fonte de transcricao",
      "Escolhe de onde vem o texto: Whisper local normal, Whisper local de baixa latencia, teste por texto ou API externa."),
    transcriptSource);
  engineForm->addRow(
    createInfoLabel(
      "Dry-run",
      "Quando ligado, o bot detecta gatilhos mas nao envia mensagens no chat. Use para testar com seguranca."),
    dryRun);
  engineForm->addRow(
    createInfoLabel(
      "Logs detalhados",
      "Mostra mais detalhes tecnicos nos logs. Ajuda a depurar, mas pode deixar o log mais verboso."),
    verbose);
  engineForm->addRow(
    createInfoLabel(
      "Prefixos do modo comando",
      "Palavras usadas antes do gatilho no modo Comando. Exemplo: com prefixo 'bot', a frase 'bot plataforma' dispara o gatilho 'plataforma'."),
    commandPrefixes);
  engineForm->addRow(
    createInfoLabel(
      "Cooldown global (seg)",
      "Tempo minimo entre disparos do bot como um todo. Digite em segundos. Exemplo: 20 equivale a 20 segundos."),
    globalCooldownMs);
  engineForm->addRow(
    createInfoLabel(
      "Dedupe de mensagem (seg)",
      "Evita repetir a mesma mensagem em um intervalo curto. Digite em segundos. Exemplo: 120 equivale a 2 minutos."),
    messageDedupeMs);
  engineForm->addRow(
    createInfoLabel(
      "Multiplos gatilhos",
      "Permite que mais de uma regra dispare no mesmo trecho transcrito. Normalmente e melhor deixar desligado para evitar spam."),
    allowMultipleMatches);
  engineForm->addRow(
    createInfoLabel(
      "Historico de chunks",
      "Quantidade de trechos recentes usados como contexto. Ajuda quando a frase cai quebrada em mais de um pedaco."),
    transcriptHistorySize);

  auto* audioGroup = new QGroupBox("Captura de audio");
  auto* audioForm = new QFormLayout(audioGroup);
  prepareGroupLayout(audioForm);
  audioForm->setFieldGrowthPolicy(QFormLayout::ExpandingFieldsGrow);

  auto* audioInputFormat = createSelect({
    {"Windows dshow", "dshow"},
    {"Linux pulse", "pulse"},
    {"Linux alsa", "alsa"},
    {"macOS avfoundation", "avfoundation"},
  });
  m_audioDevicePicker = new QComboBox();
  m_audioDevicePicker->setEditable(true);
  auto* audioSegmentSeconds = createSpinBox(1, 120);
  auto* audioPollIntervalMs = createSpinBox(100, 60000, 100);
  auto* audioMinChunkAgeMs = createSpinBox(0, 60000, 100);
  auto* audioSkipSilence = new QCheckBox("Ignorar silencio antes de transcrever");
  auto* audioSilenceRmsThreshold = createDoubleSpinBox(0.0, 1.0, 0.0005, 4);
  auto* audioSilencePeakThreshold = createDoubleSpinBox(0.0, 1.0, 0.001, 4);
  auto* audioLiveWindowMs = createSpinBox(200, 20000, 100);
  auto* audioLiveStepMs = createSpinBox(100, 10000, 100);
  auto* audioLiveMinAudioMs = createSpinBox(100, 10000, 100);
  auto* audioLiveMaxBufferMs = createSpinBox(500, 30000, 100);
  auto* audioLiveDuplicateWindowMs = createSpinBox(0, 30000, 100);

  registerField("audioInputFormat", audioInputFormat);
  registerField("audioDeviceName", m_audioDevicePicker);
  registerField("audioSegmentSeconds", audioSegmentSeconds);
  registerField("audioPollIntervalMs", audioPollIntervalMs);
  registerField("audioMinChunkAgeMs", audioMinChunkAgeMs);
  registerField("audioSkipSilence", audioSkipSilence);
  registerField("audioSilenceRmsThreshold", audioSilenceRmsThreshold);
  registerField("audioSilencePeakThreshold", audioSilencePeakThreshold);
  registerField("audioLiveWindowMs", audioLiveWindowMs);
  registerField("audioLiveStepMs", audioLiveStepMs);
  registerField("audioLiveMinAudioMs", audioLiveMinAudioMs);
  registerField("audioLiveMaxBufferMs", audioLiveMaxBufferMs);
  registerField("audioLiveDuplicateWindowMs", audioLiveDuplicateWindowMs);

  audioForm->addRow(
    createInfoLabel(
      "Formato de entrada",
      "Backend de captura do ffmpeg. Use Windows dshow no Windows, pulse/alsa no Linux ou avfoundation no macOS."),
    audioInputFormat);
  audioForm->addRow(
    createInfoLabel(
      "Dispositivo de audio",
      "Nome do microfone, cabo virtual ou monitor do OBS que o bot deve escutar."),
    m_audioDevicePicker);

  auto* deviceActions = new QWidget();
  auto* deviceActionsLayout = new QHBoxLayout(deviceActions);
  deviceActionsLayout->setContentsMargins(0, 0, 0, 0);
  deviceActionsLayout->setSpacing(8);
  auto* configLoadDevicesButton = new QPushButton("Listar dispositivos");
  configLoadDevicesButton->setObjectName("secondaryButton");
  auto* deviceActionsHint = new QLabel("Escolha um item da lista ou cole o nome manualmente.");
  deviceActionsHint->setObjectName("mutedPlainLabel");
  deviceActionsHint->setWordWrap(true);
  deviceActionsLayout->addWidget(configLoadDevicesButton);
  deviceActionsLayout->addWidget(deviceActionsHint, 1);
  audioForm->addRow(
    createInfoLabel(
      "Dispositivos encontrados",
      "Carrega os dispositivos do ffmpeg e preenche o seletor acima. Equivale ao botao Listar Dispositivos do painel web."),
    deviceActions);
  connect(configLoadDevicesButton, &QPushButton::clicked, this, [this]() {
    refreshDevices(false);
  });

  audioForm->addRow(
    createInfoLabel(
      "Segmento (segundos)",
      "Tamanho do bloco de audio no modo Whisper Local normal. Maior da mais contexto e mais latencia; menor reage mais rapido e pode cortar frases."),
    audioSegmentSeconds);
  audioForm->addRow(
    createInfoLabel(
      "Poll do audio (ms)",
      "De quanto em quanto tempo o bot verifica se existe audio novo pronto para processar. Menor e mais rapido, mas usa mais CPU."),
    audioPollIntervalMs);
  audioForm->addRow(
    createInfoLabel(
      "Idade minima do chunk (ms)",
      "Tempo que o bot espera antes de ler um arquivo de audio recem-criado. Evita processar arquivo ainda sendo gravado."),
    audioMinChunkAgeMs);
  audioForm->addRow(
    createInfoLabel(
      "Pular silencio",
      "Quando ligado, o bot tenta ignorar trechos silenciosos antes de chamar o Whisper. Reduz trabalho inutil e falso positivo."),
    audioSkipSilence);
  audioForm->addRow(
    createInfoLabel(
      "Limite RMS",
      "Energia media minima para tratar o audio como fala. Aumente se estiver pegando ruido; diminua se estiver ignorando voz baixa."),
    audioSilenceRmsThreshold);
  audioForm->addRow(
    createInfoLabel(
      "Limite de pico",
      "Pico minimo do audio para ajudar a decidir se ha fala. Aumente para filtrar mais ruido; diminua para aceitar falas mais baixas."),
    audioSilencePeakThreshold);
  audioForm->addRow(
    createInfoLabel(
      "Janela live (ms)",
      "No modo Baixa Latencia, define quanto audio recente entra em cada transcricao. Maior da mais contexto; menor reduz latencia."),
    audioLiveWindowMs);
  audioForm->addRow(
    createInfoLabel(
      "Passo live (ms)",
      "No modo Baixa Latencia, define de quanto em quanto tempo o bot tenta transcrever novamente. Menor e mais responsivo, mas mais pesado."),
    audioLiveStepMs);
  audioForm->addRow(
    createInfoLabel(
      "Audio minimo live (ms)",
      "No modo Baixa Latencia, quantidade minima de audio antes de tentar transcrever. Muito baixo pode cortar fala; muito alto aumenta demora."),
    audioLiveMinAudioMs);
  audioForm->addRow(
    createInfoLabel(
      "Buffer maximo live (ms)",
      "No modo Baixa Latencia, maximo de audio mantido em memoria para contexto. Maior da mais contexto, mas pode aumentar repeticao/custo local."),
    audioLiveMaxBufferMs);
  audioForm->addRow(
    createInfoLabel(
      "Janela anti-duplicata (ms)",
      "No modo Baixa Latencia, evita repetir a mesma transcricao logo em seguida."),
    audioLiveDuplicateWindowMs);

  auto* whisperGroup = new QGroupBox("Whisper");
  auto* whisperForm = new QFormLayout(whisperGroup);
  prepareGroupLayout(whisperForm);
  whisperForm->setFieldGrowthPolicy(QFormLayout::ExpandingFieldsGrow);

  auto* whisperCliPath = new QLineEdit();
  auto* whisperModelPath = new QLineEdit();
  auto* whisperThreads = createSpinBox(1, 128);
  auto* whisperLanguage = new QLineEdit();
  auto* whisperUseGpu = new QCheckBox("Usar aceleracao quando disponivel");
  auto* whisperPrompt = new QPlainTextEdit();
  whisperPrompt->setMinimumHeight(96);

  registerField("whisperCliPath", whisperCliPath);
  registerField("whisperModelPath", whisperModelPath);
  registerField("whisperThreads", whisperThreads);
  registerField("whisperLanguage", whisperLanguage);
  registerField("whisperUseGpu", whisperUseGpu);
  registerField("whisperPrompt", whisperPrompt);

  whisperForm->addRow(
    createInfoLabel(
      "Whisper CLI",
      "Caminho do executavel whisper-cli usado para transcrever localmente."),
    whisperCliPath);
  whisperForm->addRow(
    createInfoLabel(
      "Modelo Whisper",
      "Caminho do modelo local, por exemplo ggml-base.bin ou ggml-small.bin."),
    whisperModelPath);
  whisperForm->addRow(
    createInfoLabel(
      "Threads",
      "Quantidade de threads de CPU usadas pelo Whisper. Mais threads pode acelerar, mas pesa mais no PC."),
    whisperThreads);
  whisperForm->addRow(
    createInfoLabel(
      "Idioma",
      "Idioma esperado da fala. Para portugues, use pt."),
    whisperLanguage);
  whisperForm->addRow(
    createInfoLabel(
      "Usar GPU",
      "Tenta usar aceleracao se o whisper.cpp tiver sido compilado com suporte. Se nao tiver certeza, deixe desligado."),
    whisperUseGpu);
  whisperForm->addRow(
    createInfoLabel(
      "Prompt",
      "Palavras/frases de contexto para ajudar o Whisper a reconhecer termos importantes, como like, plataforma ou nomes proprios."),
    whisperPrompt);

  auto* youtubeGroup = new QGroupBox("YouTube / OAuth");
  auto* youtubeForm = new QFormLayout(youtubeGroup);
  prepareGroupLayout(youtubeForm);
  youtubeForm->setFieldGrowthPolicy(QFormLayout::ExpandingFieldsGrow);

  auto* youtubeClientSecretPath = new QLineEdit();
  auto* youtubeTokenPath = new QLineEdit();
  auto* youtubeOauthPort = createSpinBox(1, 65535);

  registerField("youtubeClientSecretPath", youtubeClientSecretPath);
  registerField("youtubeTokenPath", youtubeTokenPath);
  registerField("youtubeOauthPort", youtubeOauthPort);

  youtubeForm->addRow(
    createInfoLabel(
      "OAuth JSON",
      "Caminho do arquivo google-oauth-client.json baixado do Google Cloud."),
    youtubeClientSecretPath);
  youtubeForm->addRow(
    createInfoLabel(
      "Token OAuth",
      "Caminho do token salvo depois do login Google. Apague ou use Trocar conta Google para refazer login."),
    youtubeTokenPath);
  youtubeForm->addRow(
    createInfoLabel(
      "Porta OAuth",
      "Porta local usada durante a autorizacao do Google. Normalmente 8787 esta bom."),
    youtubeOauthPort);

  settingsLayout->addWidget(engineGroup);
  settingsLayout->addWidget(audioGroup);
  settingsLayout->addWidget(whisperGroup);
  settingsLayout->addWidget(youtubeGroup);
  settingsLayout->addStretch(1);

  leftScroll->setWidget(settingsHost);

  auto* rulesGroup = new QGroupBox("Regras de disparo");
  auto* rulesLayout = new QVBoxLayout(rulesGroup);
  prepareGroupLayout(rulesLayout);
  auto* rulesHint = new QLabel(
    "Use uma linha ou varios gatilhos separados por virgula. Para cenarios bem especificos, o painel web continua disponivel.");
  rulesHint->setWordWrap(true);
  rulesHint->setObjectName("mutedLabel");
  auto* rulesButtons = new QHBoxLayout();
  m_addRuleButton = new QPushButton("Nova regra");
  m_removeRuleButton = new QPushButton("Remover selecionada");
  rulesButtons->addWidget(m_addRuleButton);
  rulesButtons->addWidget(m_removeRuleButton);
  rulesButtons->addStretch(1);

  m_rulesTable = new QTableWidget(0, 6);
  m_rulesTable->setHorizontalHeaderLabels({
    "Ativa",
    "ID",
    "Modo",
    "Gatilhos",
    "Mensagem",
    "Cooldown (seg)",
  });
  const QStringList ruleHeaderTooltips = {
    "Liga ou desliga a regra sem apagar.",
    "Nome interno da regra. Use algo curto e unico, como pedir-like.",
    "Como a frase transcrita sera comparada com os gatilhos: Contem, Comeca com, Exato ou Comando.",
    "Palavras/frases que disparam a regra. Separe por virgula ou quebra de linha.",
    "Texto que sera enviado no chat quando a regra disparar.",
    "Tempo minimo desta regra antes de poder disparar de novo, em segundos. Vazio usa o padrao.",
  };
  for (int index = 0; index < ruleHeaderTooltips.size(); ++index) {
    if (auto* headerItem = m_rulesTable->horizontalHeaderItem(index)) {
      headerItem->setToolTip(ruleHeaderTooltips[index]);
    }
  }
  m_rulesTable->setSelectionBehavior(QAbstractItemView::SelectRows);
  m_rulesTable->setSelectionMode(QAbstractItemView::SingleSelection);
  m_rulesTable->setAlternatingRowColors(true);
  m_rulesTable->setShowGrid(false);
  m_rulesTable->setWordWrap(true);
  m_rulesTable->verticalHeader()->setVisible(false);
  m_rulesTable->verticalHeader()->setDefaultSectionSize(54);
  m_rulesTable->horizontalHeader()->setSectionResizeMode(0, QHeaderView::ResizeToContents);
  m_rulesTable->horizontalHeader()->setSectionResizeMode(1, QHeaderView::ResizeToContents);
  m_rulesTable->horizontalHeader()->setSectionResizeMode(2, QHeaderView::ResizeToContents);
  m_rulesTable->horizontalHeader()->setSectionResizeMode(3, QHeaderView::Stretch);
  m_rulesTable->horizontalHeader()->setSectionResizeMode(4, QHeaderView::Stretch);
  m_rulesTable->horizontalHeader()->setSectionResizeMode(5, QHeaderView::ResizeToContents);

  rulesLayout->addWidget(rulesHint);
  rulesLayout->addLayout(rulesButtons);
  rulesLayout->addWidget(m_rulesTable, 1);

  rootLayout->addWidget(leftScroll, 1);
  rootLayout->addWidget(rulesGroup, 1);

  updateConditionalFields();

  tabs->addTab(tab, "Configuracao");
}

void MainWindow::applyTheme() {
  setStyleSheet(R"(
    QWidget {
      background: transparent;
      color: #edf4ff;
      font-family: "Aptos", "Segoe UI Variable", "Trebuchet MS", sans-serif;
      font-size: 14px;
    }
    QMainWindow {
      background: qradialgradient(cx:0.06, cy:0.02, radius:0.9, fx:0.06, fy:0.02, stop:0 rgba(88, 166, 255, 62), stop:0.36 rgba(8, 17, 31, 255), stop:1 rgba(6, 13, 23, 255));
    }
    QWidget#appRoot {
      background: transparent;
    }
    QFrame#heroCard {
      background: rgba(9, 18, 34, 225);
      border: 1px solid rgba(123, 181, 255, 46);
      border-radius: 24px;
    }
    QLabel#eyebrowLabel {
      color: #87f0ce;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 2px;
      background: transparent;
    }
    QLabel#heroTitle {
      color: #f4f8ff;
      font-size: 42px;
      font-weight: 800;
      background: transparent;
    }
    QLabel#heroCopy {
      color: #b4c6df;
      font-size: 15px;
      line-height: 150%;
      background: transparent;
    }
    QTabWidget::pane {
      border: none;
      background: transparent;
      margin-top: 12px;
    }
    QTabBar::tab {
      background: rgba(88, 166, 255, 28);
      border: 1px solid rgba(88, 166, 255, 64);
      border-radius: 16px;
      padding: 10px 18px;
      margin-right: 8px;
      color: #dceaff;
    }
    QTabBar::tab:selected {
      background: qlineargradient(x1:0, y1:0, x2:1, y2:1, stop:0 #58a6ff, stop:1 #7c8cff);
      color: #ffffff;
      border-color: rgba(255, 255, 255, 45);
    }
    QGroupBox {
      border: 1px solid rgba(123, 181, 255, 46);
      border-radius: 22px;
      margin-top: 24px;
      padding: 14px 18px 18px 18px;
      font-weight: 700;
      font-size: 16px;
      background: rgba(9, 18, 34, 225);
    }
    QGroupBox::title {
      subcontrol-origin: margin;
      subcontrol-position: top left;
      left: 18px;
      top: 2px;
      padding: 4px 12px;
      color: #f3f7ff;
      background: rgba(8, 17, 31, 235);
      border-radius: 9px;
    }
    QLabel#statusKeyBadge {
      color: #9eb6d4;
      background: rgba(13, 26, 48, 190);
      border: 1px solid rgba(255, 255, 255, 14);
      border-radius: 12px;
      padding: 7px 10px;
      font-size: 12px;
      font-weight: 800;
    }
    QLabel#statusValueBadge {
      color: #f3f7ff;
      background: rgba(13, 26, 48, 135);
      border: 1px solid rgba(255, 255, 255, 14);
      border-radius: 12px;
      padding: 7px 10px;
      font-size: 13px;
      font-weight: 700;
    }
    QLabel#fieldLabel {
      color: #edf4ff;
      font-weight: 600;
      background: transparent;
    }
    QToolButton#infoButton {
      background: transparent;
      border: none;
      padding: 0px;
      margin: 0px;
      icon-size: 14px;
    }
    QToolButton#infoButton:hover {
      background: rgba(123, 181, 255, 46);
      border-radius: 9px;
    }
    QLabel#mutedLabel {
      color: #9eb6d4;
      background: rgba(13, 26, 48, 120);
      border-radius: 12px;
      padding: 8px 10px;
    }
    QLabel#noticeLabel {
      color: #dbe9ff;
      background: rgba(88, 166, 255, 28);
      border: 1px solid rgba(88, 166, 255, 58);
      border-radius: 14px;
      padding: 10px 12px;
      font-weight: 600;
    }
    QLabel#mutedPlainLabel {
      color: #9eb6d4;
      background: transparent;
      padding: 0px;
    }
    QLabel#cardTitle {
      color: #f3f7ff;
      font-size: 15px;
      font-weight: 800;
      background: transparent;
    }
    QLabel#statusPill {
      color: #dbe9ff;
      background: rgba(255, 255, 255, 20);
      border: 1px solid rgba(255, 255, 255, 34);
      border-radius: 15px;
      padding: 6px 12px;
      font-weight: 800;
    }
    QLabel#statusPill[state="running"] {
      color: #07131f;
      background: #87f0ce;
      border-color: #87f0ce;
    }
    QLabel#statusPill[state="starting"] {
      color: #07131f;
      background: #ffd166;
      border-color: #ffd166;
    }
    QLabel#statusPill[state="error"] {
      color: #ffffff;
      background: #ff647c;
      border-color: #ff647c;
    }
    QLabel#statusPill[state="offline"] {
      color: #dbe9ff;
      background: rgba(255, 255, 255, 12);
      border-color: rgba(255, 255, 255, 24);
    }
    QFrame#authCard {
      background: rgba(255, 209, 102, 28);
      border: 1px solid rgba(255, 209, 102, 86);
      border-radius: 20px;
    }
    QPushButton {
      background: rgba(88, 166, 255, 28);
      border: 1px solid rgba(88, 166, 255, 64);
      border-radius: 18px;
      padding: 10px 18px;
      min-height: 22px;
      font-weight: 700;
    }
    QPushButton:hover {
      background: rgba(88, 166, 255, 48);
      border-color: rgba(135, 240, 206, 90);
    }
    QPushButton#primaryButton {
      background: qlineargradient(x1:0, y1:0, x2:1, y2:1, stop:0 #58a6ff, stop:1 #7c8cff);
      border: none;
      color: #ffffff;
    }
    QPushButton#secondaryButton {
      background: rgba(88, 166, 255, 32);
      border: 1px solid rgba(88, 166, 255, 72);
      color: #edf4ff;
    }
    QPushButton#ghostButton {
      background: rgba(255, 255, 255, 12);
      border: 1px solid rgba(255, 255, 255, 28);
      color: #9eb6d4;
    }
    QPushButton:disabled {
      color: #7590af;
      background: rgba(255, 255, 255, 10);
      border-color: rgba(255, 255, 255, 24);
    }
    QListWidget,
    QPlainTextEdit,
    QLineEdit,
    QComboBox,
    QSpinBox,
    QDoubleSpinBox,
    QTableWidget,
    QScrollArea {
      background: rgba(255, 255, 255, 12);
      border: 1px solid rgba(255, 255, 255, 24);
      border-radius: 16px;
      padding: 8px;
      selection-background-color: rgba(88, 166, 255, 92);
      selection-color: #ffffff;
    }
    QPlainTextEdit:disabled,
    QLineEdit:disabled,
    QComboBox:disabled,
    QSpinBox:disabled,
    QDoubleSpinBox:disabled {
      color: #7188a7;
      background: rgba(255, 255, 255, 6);
      border-color: rgba(255, 255, 255, 12);
    }
    QCheckBox:disabled {
      color: #7188a7;
    }
    QHeaderView::section {
      background: rgba(16, 35, 63, 245);
      color: #dbe9ff;
      border: none;
      border-right: 1px solid rgba(123, 181, 255, 28);
      padding: 10px;
      font-weight: 800;
    }
    QTableWidget {
      gridline-color: transparent;
      alternate-background-color: rgba(255, 255, 255, 16);
      background: rgba(9, 18, 34, 190);
    }
    QTableWidget::item {
      border-bottom: 1px solid rgba(255, 255, 255, 14);
      padding: 8px;
    }
    QComboBox::drop-down {
      border: none;
      width: 28px;
    }
    QSpinBox::up-button,
    QDoubleSpinBox::up-button {
      subcontrol-origin: border;
      subcontrol-position: top right;
      width: 26px;
      border-left: 1px solid rgba(123, 181, 255, 35);
      border-bottom: 1px solid rgba(123, 181, 255, 26);
      border-top-right-radius: 14px;
      background: rgba(88, 166, 255, 28);
    }
    QSpinBox::up-arrow,
    QDoubleSpinBox::up-arrow {
      image: url(:/icons/spin-up.svg);
      width: 9px;
      height: 9px;
    }
    QSpinBox::down-button,
    QDoubleSpinBox::down-button {
      subcontrol-origin: border;
      subcontrol-position: bottom right;
      width: 26px;
      border-left: 1px solid rgba(123, 181, 255, 35);
      border-bottom-right-radius: 14px;
      background: rgba(88, 166, 255, 20);
    }
    QSpinBox::down-arrow,
    QDoubleSpinBox::down-arrow {
      image: url(:/icons/spin-down.svg);
      width: 9px;
      height: 9px;
    }
    QSpinBox::up-button:hover,
    QSpinBox::down-button:hover,
    QDoubleSpinBox::up-button:hover,
    QDoubleSpinBox::down-button:hover {
      background: rgba(88, 166, 255, 58);
    }
    QCheckBox {
      spacing: 8px;
    }
    QCheckBox::indicator {
      width: 16px;
      height: 16px;
    }
  )");
}

void MainWindow::startBackend() {
  m_backendPort = reserveFreePort();
  m_backendUrl = QString("http://127.0.0.1:%1").arg(m_backendPort);

#ifdef Q_OS_WIN
  if (startBackendHiddenWindows()) {
    m_connectionLabel->setText(
      QString("Iniciando backend oculto em %1").arg(m_backendUrl));
    appendDesktopNote(
      QString("Backend Node iniciado oculto em %1 (pid=%2)")
        .arg(m_backendUrl)
        .arg(m_backendPid));
    refreshAll();
    m_pollTimer->start();
    return;
  }
#endif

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
  refreshAll();
  m_pollTimer->start();
}

bool MainWindow::startBackendHiddenWindows() {
  QString escapedRepoRoot = m_repoRoot;
  escapedRepoRoot.replace("'", "''");

  const QString command =
    QString(
      "$env:BOT_APP_PORT='%1'; "
      "$p = Start-Process -FilePath 'node' -ArgumentList 'src/app-server.js' "
      "-WorkingDirectory '%2' -WindowStyle Hidden -PassThru; "
      "Write-Output $p.Id;")
      .arg(m_backendPort)
      .arg(escapedRepoRoot);

  QProcess launcher;
  launcher.start(
    "powershell",
    {
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-Command",
      command,
    });

  if (!launcher.waitForStarted(2500)) {
    QMessageBox::critical(
      this,
      "Falha ao iniciar backend",
      QString("Nao foi possivel iniciar o launcher oculto do backend.\n\n%1")
        .arg(launcher.errorString()));
    return false;
  }

  if (!launcher.waitForFinished(5000)) {
    launcher.kill();
    QMessageBox::critical(
      this,
      "Falha ao iniciar backend",
      "O launcher do backend excedeu o tempo limite.");
    return false;
  }

  const QString stderrText =
    QString::fromUtf8(launcher.readAllStandardError()).trimmed();
  const QString stdoutText =
    QString::fromUtf8(launcher.readAllStandardOutput()).trimmed();

  bool ok = false;
  const qint64 pid = stdoutText.toLongLong(&ok);
  if (!ok || pid <= 0) {
    QMessageBox::critical(
      this,
      "Falha ao iniciar backend",
      QString("Nao foi possivel obter o PID do backend oculto.\n\nSaida: %1\nErro: %2")
        .arg(stdoutText, stderrText));
    return false;
  }

  m_backendPid = pid;
  return true;
}

void MainWindow::stopBackend() {
  if (m_pollTimer->isActive()) {
    m_pollTimer->stop();
  }

#ifdef Q_OS_WIN
  if (m_backendPid > 0) {
    QProcess killer;
    killer.start(
      "taskkill",
      {
        "/PID",
        QString::number(m_backendPid),
        "/T",
        "/F",
      });
    killer.waitForFinished(4000);
    m_backendPid = 0;
  }
#endif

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
  sendJsonRequest(
    "GET",
    "/api/status",
    QByteArray(),
    [this](const QJsonObject& payload) {
      updateStatusFromPayload(payload);
    },
    true);
}

void MainWindow::refreshLogs() {
  sendJsonRequest(
    "GET",
    "/api/logs",
    QByteArray(),
    [this](const QJsonObject& payload) {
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
    },
    true);
}

void MainWindow::refreshTranscripts() {
  sendJsonRequest(
    "GET",
    "/api/transcripts",
    QByteArray(),
    [this](const QJsonObject& payload) {
      const QJsonArray transcripts = payload.value("transcripts").toArray();
      m_transcriptsList->clear();

      for (const QJsonValue& item : transcripts) {
        const QJsonObject entry = item.toObject();
        m_transcriptsList->addItem(
          QString("[%1] %2")
            .arg(entry.value("source").toString(),
                 entry.value("text").toString()));
      }
    },
    true);
}

void MainWindow::refreshDevices(bool quiet) {
  sendJsonRequest(
    "GET",
    "/api/audio-devices",
    QByteArray(),
    [this](const QJsonObject& payload) {
      const QJsonArray devices = payload.value("devices").toArray();
      const QString currentDevice =
        m_audioDevicePicker ? m_audioDevicePicker->currentText() : QString();

      m_devicesList->clear();
      if (m_audioDevicePicker) {
        m_audioDevicePicker->blockSignals(true);
        m_audioDevicePicker->clear();
        m_audioDevicePicker->addItem("");
      }

      for (const QJsonValue& item : devices) {
        const QJsonObject entry = item.toObject();
        const QString label = entry.value("label").toString();
        m_devicesList->addItem(label);
        if (m_audioDevicePicker) {
          m_audioDevicePicker->addItem(label);
        }
      }

      if (m_audioDevicePicker) {
        if (!currentDevice.isEmpty() &&
            m_audioDevicePicker->findText(currentDevice) == -1) {
          m_audioDevicePicker->addItem(currentDevice);
        }
        m_audioDevicePicker->setCurrentText(currentDevice);
        m_audioDevicePicker->blockSignals(false);
      }
    },
    quiet);
}

void MainWindow::refreshConfig(bool quiet) {
  sendJsonRequest(
    "GET",
    "/api/config",
    QByteArray(),
    [this](const QJsonObject& payload) {
      updateConfigFromPayload(payload);
    },
    quiet);
}

void MainWindow::updateStatusFromPayload(const QJsonObject& payload) {
  const QJsonObject status = payload.value("status").toObject();
  const QJsonObject summary = status.value("configSummary").toObject();
  const QJsonObject metrics = status.value("metrics").toObject();

  m_backendReady = true;
  m_connectionLabel->setText(QString("Online em %1").arg(m_backendUrl));
  setStatusBadge(status.value("status").toString("stopped"));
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
  if (m_authCard) {
    m_authCard->setVisible(!m_authUrl.isEmpty());
  }
  if (m_authCardButton) {
    m_authCardButton->setEnabled(!m_authUrl.isEmpty());
  }
  m_openPanelButton->setEnabled(true);
  m_resetAuthButton->setEnabled(true);
  m_startButton->setEnabled(status.value("status").toString() != "running" &&
                            status.value("status").toString() != "starting");
  m_stopButton->setEnabled(status.value("status").toString() == "running");

  if (!m_configLoaded) {
    refreshConfig(true);
  }
  if (m_devicesList->count() == 0) {
    refreshDevices(true);
  }
}

void MainWindow::updateConfigFromPayload(const QJsonObject& payload) {
  const QJsonObject settings = payload.value("settings").toObject();
  for (auto it = settings.begin(); it != settings.end(); ++it) {
    setSettingValue(it.key(), it.value());
  }

  m_rulesTable->setRowCount(0);
  for (const QJsonValue& value : payload.value("rules").toArray()) {
    addRuleRow(value.toObject());
  }

  m_configLoaded = true;
  updateConditionalFields();
}

void MainWindow::updateConditionalFields() {
  const QString source = currentTranscriptSource();
  const bool isChunkedAudioSource =
    source == "ffmpeg-whispercpp" || source == "ffmpeg-openai";
  const bool isLiveWhisperSource = source == "ffmpeg-whispercpp-live";
  const bool isAudioSource = isChunkedAudioSource || isLiveWhisperSource;
  const bool isLocalWhisperSource =
    source == "ffmpeg-whispercpp" || source == "ffmpeg-whispercpp-live";

  const QString audioReason =
    "Este campo so e usado quando a fonte de transcricao captura audio via ffmpeg.";
  const QString chunkReason =
    "Este campo so e usado nos modos de audio em chunks: Whisper Local ou OpenAI.";
  const QString liveReason =
    "Este campo so e usado quando a fonte de transcricao esta em Whisper Local Baixa Latencia.";
  const QString whisperReason =
    "Este campo so e usado nas fontes locais do Whisper: Whisper Local ou Whisper Local Baixa Latencia.";

  if (m_conditionalNoticeLabel) {
    QString notice;
    if (source == "ffmpeg-whispercpp-live") {
      notice =
        "Fonte atual: Whisper Local Baixa Latencia. Campos de live estao liberados; campos de chunks "
        "(Segmento, Poll do audio e Idade minima) ficam bloqueados porque este modo usa audio continuo.";
    } else if (source == "ffmpeg-whispercpp") {
      notice =
        "Fonte atual: Whisper Local. Campos de chunks estao liberados; campos de live ficam bloqueados "
        "porque este modo processa blocos de audio fechados.";
    } else if (source == "ffmpeg-openai") {
      notice =
        "Fonte atual: OpenAI. Campos de captura por chunks estao liberados; campos do Whisper local e "
        "campos de live ficam bloqueados porque a transcricao usa API externa.";
    } else if (source == "stdin") {
      notice =
        "Fonte atual: Teste por texto. Campos de audio e Whisper ficam bloqueados porque este modo nao "
        "escuta microfone/dispositivo.";
    } else {
      notice =
        "Escolha uma fonte de transcricao para liberar os campos compativeis com esse modo.";
    }
    m_conditionalNoticeLabel->setText(notice);
  }

  const QStringList audioFields = {
    "audioInputFormat",
    "audioDeviceName",
    "audioSkipSilence",
    "audioSilenceRmsThreshold",
    "audioSilencePeakThreshold",
  };
  for (const QString& key : audioFields) {
    setSettingFieldEnabled(key, isAudioSource, audioReason);
  }

  const QStringList chunkFields = {
    "audioSegmentSeconds",
    "audioPollIntervalMs",
    "audioMinChunkAgeMs",
  };
  for (const QString& key : chunkFields) {
    setSettingFieldEnabled(key, isChunkedAudioSource, chunkReason);
  }

  const QStringList liveFields = {
    "audioLiveWindowMs",
    "audioLiveStepMs",
    "audioLiveMinAudioMs",
    "audioLiveMaxBufferMs",
    "audioLiveDuplicateWindowMs",
  };
  for (const QString& key : liveFields) {
    setSettingFieldEnabled(key, isLiveWhisperSource, liveReason);
  }

  const QStringList whisperFields = {
    "whisperCliPath",
    "whisperModelPath",
    "whisperThreads",
    "whisperLanguage",
    "whisperUseGpu",
    "whisperPrompt",
  };
  for (const QString& key : whisperFields) {
    setSettingFieldEnabled(key, isLocalWhisperSource, whisperReason);
  }
}

void MainWindow::setStatusBadge(const QString& status) {
  if (!m_statusBadgeLabel) {
    return;
  }

  const QString normalized = status.isEmpty() ? "stopped" : status;
  m_statusBadgeLabel->setText(formatStatusText(normalized));
  m_statusBadgeLabel->setProperty("state", normalized);
  refreshStyle(m_statusBadgeLabel);
}

void MainWindow::addRuleRow(const QJsonObject& rule) {
  const int row = m_rulesTable->rowCount();
  m_rulesTable->insertRow(row);

  auto* enabledItem = new QTableWidgetItem();
  enabledItem->setFlags(
    Qt::ItemIsEnabled | Qt::ItemIsSelectable | Qt::ItemIsUserCheckable);
  enabledItem->setCheckState(rule.value("enabled").toBool(true) ? Qt::Checked : Qt::Unchecked);
  m_rulesTable->setItem(row, 0, enabledItem);

  auto* idItem = new QTableWidgetItem(rule.value("id").toString());
  QStringList triggers;
  for (const QJsonValue& value : rule.value("triggers").toArray()) {
    triggers.append(value.toString());
  }
  auto* triggersItem = new QTableWidgetItem(triggers.join(", "));
  auto* messageItem = new QTableWidgetItem(rule.value("message").toString());
  auto* cooldownItem = new QTableWidgetItem(
    rule.contains("cooldownMs") && !rule.value("cooldownMs").isNull()
      ? millisecondsToSecondsText(rule.value("cooldownMs").toInt())
      : QString());

  m_rulesTable->setItem(row, 1, idItem);
  m_rulesTable->setItem(row, 3, triggersItem);
  m_rulesTable->setItem(row, 4, messageItem);
  m_rulesTable->setItem(row, 5, cooldownItem);

  auto* modeCombo = createSelect({
    {"Contem", "contains"},
    {"Comeca com", "startsWith"},
    {"Exato", "exact"},
    {"Comando", "command"},
  });
  modeCombo->setToolTip(
    "Contem: gatilho em qualquer parte da frase.\n"
    "Comeca com: a frase precisa comecar com o gatilho.\n"
    "Exato: a frase precisa ser exatamente o gatilho.\n"
    "Comando: exige um prefixo configurado, como bot ou comando, antes do gatilho.");
  setComboValue(modeCombo, rule.value("matchMode").toString("contains"));
  m_rulesTable->setCellWidget(row, 2, modeCombo);
}

QJsonObject MainWindow::collectSettingsObject() const {
  QJsonObject settings;
  for (auto it = m_settingFields.begin(); it != m_settingFields.end(); ++it) {
    settings.insert(it.key(), getSettingValue(it.key()));
  }
  return settings;
}

QJsonArray MainWindow::collectRulesArray() const {
  QJsonArray rules;

  for (int row = 0; row < m_rulesTable->rowCount(); ++row) {
    const QString id = tableItemText(m_rulesTable, row, 1).trimmed();
    const QString triggersText = tableItemText(m_rulesTable, row, 3).trimmed();
    const QString message = tableItemText(m_rulesTable, row, 4).trimmed();

    if (id.isEmpty() && triggersText.isEmpty() && message.isEmpty()) {
      continue;
    }

    QJsonObject rule;
    const auto* enabledItem = m_rulesTable->item(row, 0);
    rule.insert(
      "enabled",
      !enabledItem || enabledItem->checkState() == Qt::Checked);
    rule.insert(
      "id",
      id.isEmpty() ? QString("rule-%1").arg(rules.size() + 1) : id);

    if (auto* modeCombo = qobject_cast<QComboBox*>(m_rulesTable->cellWidget(row, 2))) {
      rule.insert("matchMode", comboValue(modeCombo));
    } else {
      rule.insert("matchMode", "contains");
    }

    QJsonArray triggersJson;
    for (const QString& trigger : splitTriggers(triggersText)) {
      triggersJson.append(trigger);
    }
    rule.insert("triggers", triggersJson);
    rule.insert("message", message);

    const QString cooldownText = tableItemText(m_rulesTable, row, 5).trimmed();
    if (!cooldownText.isEmpty()) {
      QString normalizedCooldown = cooldownText;
      normalizedCooldown.replace(',', '.');
      bool ok = false;
      const double cooldownSeconds = normalizedCooldown.toDouble(&ok);
      if (ok && cooldownSeconds >= 0.0) {
        rule.insert(
          "cooldownMs",
          static_cast<int>((cooldownSeconds * 1000.0) + 0.5));
      }
    }

    rules.append(rule);
  }

  return rules;
}

void MainWindow::setSettingValue(const QString& key, const QJsonValue& value) {
  QWidget* widget = m_settingFields.value(key, nullptr);
  if (!widget) {
    return;
  }

  if (auto* lineEdit = qobject_cast<QLineEdit*>(widget)) {
    lineEdit->setText(value.toString());
    return;
  }

  if (auto* plainText = qobject_cast<QPlainTextEdit*>(widget)) {
    plainText->setPlainText(value.toString());
    return;
  }

  if (auto* combo = qobject_cast<QComboBox*>(widget)) {
    setComboValue(combo, value.toString());
    return;
  }

  if (auto* checkBox = qobject_cast<QCheckBox*>(widget)) {
    checkBox->setChecked(value.toBool());
    return;
  }

  if (auto* spinBox = qobject_cast<QSpinBox*>(widget)) {
    spinBox->setValue(isSecondsUiSetting(key) ? millisecondsToUiSeconds(value) : value.toInt());
    return;
  }

  if (auto* doubleSpinBox = qobject_cast<QDoubleSpinBox*>(widget)) {
    doubleSpinBox->setValue(value.toDouble());
  }
}

QJsonValue MainWindow::getSettingValue(const QString& key) const {
  QWidget* widget = m_settingFields.value(key, nullptr);
  if (!widget) {
    return QJsonValue();
  }

  if (auto* lineEdit = qobject_cast<QLineEdit*>(widget)) {
    return lineEdit->text();
  }

  if (auto* plainText = qobject_cast<QPlainTextEdit*>(widget)) {
    return plainText->toPlainText();
  }

  if (auto* combo = qobject_cast<QComboBox*>(widget)) {
    return comboValue(combo);
  }

  if (auto* checkBox = qobject_cast<QCheckBox*>(widget)) {
    return checkBox->isChecked();
  }

  if (auto* spinBox = qobject_cast<QSpinBox*>(widget)) {
    return isSecondsUiSetting(key) ? spinBox->value() * 1000 : spinBox->value();
  }

  if (auto* doubleSpinBox = qobject_cast<QDoubleSpinBox*>(widget)) {
    return doubleSpinBox->value();
  }

  return QJsonValue();
}

QString MainWindow::currentTranscriptSource() const {
  QWidget* widget = m_settingFields.value("transcriptSource", nullptr);
  if (auto* combo = qobject_cast<QComboBox*>(widget)) {
    return comboValue(combo);
  }
  return QString();
}

void MainWindow::setSettingFieldEnabled(
  const QString& key,
  bool enabled,
  const QString& disabledReason) {
  QWidget* widget = m_settingFields.value(key, nullptr);
  if (!widget) {
    return;
  }

  if (!widget->property("conditionalBaseTooltipCaptured").toBool()) {
    widget->setProperty("conditionalBaseTooltip", widget->toolTip());
    widget->setProperty("conditionalBaseTooltipCaptured", true);
  }

  widget->setEnabled(enabled);

  if (enabled) {
    widget->setToolTip(widget->property("conditionalBaseTooltip").toString());
    return;
  }

  widget->setToolTip(disabledReason);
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
  if (status == "offline") {
    return "Offline";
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

  connect(reply, &QNetworkReply::finished, this, [this, reply, onSuccess, quiet, path]() {
    const QByteArray raw = reply->readAll();

    if (reply->error() != QNetworkReply::NoError) {
      if (quiet && path == "/api/status") {
        m_backendReady = false;
        m_connectionLabel->setText(
          QString("Backend offline em %1").arg(m_backendUrl));
        setStatusBadge("offline");
        m_startButton->setEnabled(false);
        m_stopButton->setEnabled(false);
        m_openAuthButton->setEnabled(false);
        if (m_authCard) {
          m_authCard->setVisible(false);
        }
        if (m_authCardButton) {
          m_authCardButton->setEnabled(false);
        }
        if (m_saveConfigButton) {
          m_saveConfigButton->setEnabled(false);
        }
        if (m_refreshConfigButton) {
          m_refreshConfigButton->setEnabled(false);
        }
      }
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

    if (path == "/api/status") {
      if (m_saveConfigButton) {
        m_saveConfigButton->setEnabled(true);
      }
      if (m_refreshConfigButton) {
        m_refreshConfigButton->setEnabled(true);
      }
    }

    onSuccess(document.object());
    reply->deleteLater();
  });
}
