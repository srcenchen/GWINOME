TEMPLATE = lib
CONFIG += plugin c++17
TARGET = sonoma
equals(QT_MAJOR_VERSION, 5): TARGET = sonoma5
QT += core gui waylandclient-private
SOURCES = sonoma.cpp
DESTDIR = ../qt-preview/wayland-decoration-client
