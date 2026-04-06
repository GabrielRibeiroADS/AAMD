cmake_minimum_required(VERSION 3.21)

project(LiveTriggerDeskQt LANGUAGES CXX)

file(TO_CMAKE_PATH "${CMAKE_CURRENT_SOURCE_DIR}/.." LIVE_TRIGGER_REPO_ROOT)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTOUIC ON)
set(CMAKE_AUTORCC ON)

find_package(Qt6 REQUIRED COMPONENTS Widgets Network)

qt_standard_project_setup()

qt_add_executable(LiveTriggerDeskQt WIN32
  src/main.cpp
  src/MainWindow.cpp
  src/MainWindow.h
  resources.qrc
)

target_link_libraries(LiveTriggerDeskQt
  PRIVATE
    Qt6::Widgets
    Qt6::Network
)

target_compile_definitions(LiveTriggerDeskQt
  PRIVATE
    QT_NO_KEYWORDS
    LIVE_TRIGGER_REPO_ROOT="${LIVE_TRIGGER_REPO_ROOT}"
)
