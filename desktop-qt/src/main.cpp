#include <QApplication>

#include "MainWindow.h"

int main(int argc, char* argv[]) {
  QApplication app(argc, argv);
  app.setApplicationName("LiveTriggerDeskQt");
  app.setOrganizationName("LiveTriggerDesk");

  MainWindow window(QStringLiteral(LIVE_TRIGGER_REPO_ROOT));
  window.show();

  return app.exec();
}
