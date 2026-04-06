#pragma once

#include <functional>

#include <QJsonArray>
#include <QJsonObject>
#include <QJsonValue>
#include <QMainWindow>
#include <QMap>

class QCheckBox;
class QCloseEvent;
class QComboBox;
class QDoubleSpinBox;
class QLabel;
class QListWidget;
class QNetworkAccessManager;
class QPlainTextEdit;
class QProcess;
class QPushButton;
class QTableWidget;
class QTabWidget;
class QTimer;
class QWidget;

class MainWindow : public QMainWindow {
  Q_OBJECT

public:
  explicit MainWindow(const QString& repoRoot, QWidget* parent = nullptr);
  ~MainWindow() override;

protected:
  void closeEvent(QCloseEvent* event) override;

private:
  void buildUi();
  void buildMonitorTab(QTabWidget* tabs);
  void buildConfigTab(QTabWidget* tabs);
  void applyTheme();
  void startBackend();
  void stopBackend();
  bool startBackendHiddenWindows();
  void refreshAll();
  void refreshStatus();
  void refreshLogs();
  void refreshTranscripts();
  void refreshDevices(bool quiet = true);
  void refreshConfig(bool quiet = true);
  void updateStatusFromPayload(const QJsonObject& payload);
  void updateConfigFromPayload(const QJsonObject& payload);
  void updateConditionalFields();
  void setStatusBadge(const QString& status);
  void addRuleRow(const QJsonObject& rule = QJsonObject());
  QJsonObject collectSettingsObject() const;
  QJsonArray collectRulesArray() const;
  void setSettingValue(const QString& key, const QJsonValue& value);
  QJsonValue getSettingValue(const QString& key) const;
  QString currentTranscriptSource() const;
  void setSettingFieldEnabled(
    const QString& key,
    bool enabled,
    const QString& disabledReason = QString());
  void appendDesktopNote(const QString& message);
  quint16 reserveFreePort() const;
  QString formatStatusText(const QString& status) const;
  void sendJsonRequest(
    const QString& method,
    const QString& path,
    const QByteArray& body,
    const std::function<void(const QJsonObject&)>& onSuccess,
    bool quiet = false);

  QString m_repoRoot;
  quint16 m_backendPort = 0;
  QString m_backendUrl;
  QString m_authUrl;
  bool m_backendReady = false;
  bool m_configLoaded = false;
  qint64 m_backendPid = 0;

  QProcess* m_backendProcess = nullptr;
  QNetworkAccessManager* m_network = nullptr;
  QTimer* m_pollTimer = nullptr;

  QTabWidget* m_tabs = nullptr;

  QLabel* m_connectionLabel = nullptr;
  QLabel* m_statusBadgeLabel = nullptr;
  QLabel* m_statusLabel = nullptr;
  QLabel* m_sourceLabel = nullptr;
  QLabel* m_modeLabel = nullptr;
  QLabel* m_deviceLabel = nullptr;
  QLabel* m_modelLabel = nullptr;
  QLabel* m_rulesLabel = nullptr;
  QLabel* m_metricsLabel = nullptr;
  QLabel* m_conditionalNoticeLabel = nullptr;
  QPushButton* m_startButton = nullptr;
  QPushButton* m_stopButton = nullptr;
  QPushButton* m_openPanelButton = nullptr;
  QPushButton* m_openAuthButton = nullptr;
  QPushButton* m_resetAuthButton = nullptr;
  QWidget* m_authCard = nullptr;
  QPushButton* m_authCardButton = nullptr;
  QPushButton* m_reloadDevicesButton = nullptr;
  QPushButton* m_refreshConfigButton = nullptr;
  QPushButton* m_saveConfigButton = nullptr;
  QPushButton* m_addRuleButton = nullptr;
  QPushButton* m_removeRuleButton = nullptr;
  QListWidget* m_devicesList = nullptr;
  QListWidget* m_transcriptsList = nullptr;
  QPlainTextEdit* m_logsView = nullptr;
  QComboBox* m_audioDevicePicker = nullptr;
  QTableWidget* m_rulesTable = nullptr;
  QMap<QString, QWidget*> m_settingFields;
};
