TEMPLATE = lib
CONFIG += plugin c++17
TARGET = sonoma
QT += core gui waylandclient-private
SOURCES = sonoma.cpp
DESTDIR = ../qt-preview/wayland-decoration-client
