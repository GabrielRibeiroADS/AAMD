#pragma once

#include <functional>

#include <QJsonObject>
#include <QMainWindow>

class QLabel;
class QListWidget;
class QNetworkAccessManager;
class QPlainTextEdit;
class QProcess;
class QPushButton;
class QTimer;

class MainWindow : public QMainWindow {
  Q_OBJECT

public:
  explicit MainWindow(const QString& repoRoot, QWidget* parent = nullptr);
  ~MainWindow() override;

protected:
  void closeEvent(QCloseEvent* event) override;

private:
  void buildUi();
  void applyTheme();
  void startBackend();
  void stopBackend();
  void refreshAll();
  void refreshStatus();
  void refreshLogs();
  void refreshTranscripts();
  void refreshDevices();
  void updateStatusFromPayload(const QJsonObject& payload);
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

  QProcess* m_backendProcess = nullptr;
  QNetworkAccessManager* m_network = nullptr;
  QTimer* m_pollTimer = nullptr;

  QLabel* m_connectionLabel = nullptr;
  QLabel* m_statusLabel = nullptr;
  QLabel* m_sourceLabel = nullptr;
  QLabel* m_modeLabel = nullptr;
  QLabel* m_deviceLabel = nullptr;
  QLabel* m_modelLabel = nullptr;
  QLabel* m_rulesLabel = nullptr;
  QLabel* m_metricsLabel = nullptr;
  QPushButton* m_startButton = nullptr;
  QPushButton* m_stopButton = nullptr;
  QPushButton* m_openPanelButton = nullptr;
  QPushButton* m_openAuthButton = nullptr;
  QPushButton* m_resetAuthButton = nullptr;
  QPushButton* m_reloadDevicesButton = nullptr;
  QListWidget* m_devicesList = nullptr;
  QListWidget* m_transcriptsList = nullptr;
  QPlainTextEdit* m_logsView = nullptr;
};
