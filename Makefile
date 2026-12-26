TARGET := iphone:clang:12.4:9.0
ARCHS = armv7
INSTALL_TARGET_PROCESSES = WhatsAppPort32

include $(THEOS)/makefiles/common.mk

APPLICATION_NAME = WhatsAppPort32
WhatsAppPort32_FILES = src/main.m src/AppDelegate.m src/ViewController.m
WhatsAppPort32_FRAMEWORKS = UIKit Foundation CoreGraphics WebKit AVFoundation MobileCoreServices
WhatsAppPort32_CFLAGS = -fobjc-arc -marm -Wno-error
WhatsAppPort32_USE_MODULES = 0

include $(THEOS_MAKE_PATH)/application.mk
