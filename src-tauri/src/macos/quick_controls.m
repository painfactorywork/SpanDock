#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreBluetooth/CoreBluetooth.h>
#import <CoreLocation/CoreLocation.h>
#import <CoreWLAN/CoreWLAN.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

// Every result has a value or an error, serialized across the Rust boundary.
static char *result(id value, NSString *error) {
    NSDictionary *payload = error ? @{@"error": error} : @{@"value": value ?: NSNull.null};
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    return json ? strdup(json.UTF8String) : NULL;
}

void sd_controls_free(char *pointer) { free(pointer); }

void sd_request_wifi_location(void) {
    static CLLocationManager *location;
    if (!location) location = [CLLocationManager new];
    if (location.authorizationStatus == kCLAuthorizationStatusNotDetermined) {
        [location requestWhenInUseAuthorization];
    }
}

static BOOL personal(CWNetwork *network) {
    return [network supportsSecurity:kCWSecurityWPAPersonal] ||
        [network supportsSecurity:kCWSecurityWPAPersonalMixed] ||
        [network supportsSecurity:kCWSecurityWPA2Personal] ||
        [network supportsSecurity:kCWSecurityWPA3Personal] ||
        [network supportsSecurity:kCWSecurityWPA3Transition];
}

static BOOL open_network(CWNetwork *network) {
    return [network supportsSecurity:kCWSecurityNone];
}

static char *wifi(NSString *operation, NSString *ssid, NSString *password, int number) {
    CWInterface *interface = CWWiFiClient.sharedWiFiClient.interface;
    if (!interface) return result(nil, @"Wi-Fiインターフェイスが見つかりません。");
    if ([operation isEqualToString:@"wifi_power"]) return result(@(interface.powerOn), nil);
    if ([operation isEqualToString:@"wifi_set_power"]) {
        NSError *error = nil;
        if (![interface setPower:number != 0 error:&error]) {
            return result(nil, error.localizedDescription ?: @"Wi-Fiのオン／オフを変更できませんでした。");
        }
        return result(@YES, nil);
    }
    if (!interface.powerOn) return result(nil, @"Wi-Fiはオフです。");
    if ([operation isEqualToString:@"wifi_status"]) return result(interface.ssid, nil);
    NSError *error = nil;
    NSSet<CWNetwork *> *networks = [interface scanForNetworksWithName:ssid includeHidden:NO error:&error];
    if (!networks) return result(nil, error.localizedDescription ?: @"Wi-Fiを検索できませんでした。");

    if ([operation isEqualToString:@"wifi_connect"]) {
        CWNetwork *best = nil;
        for (CWNetwork *network in networks) {
            if (![network.ssid isEqualToString:ssid]) continue;
            if (password ? !personal(network) : !open_network(network)) continue;
            if (!best || network.rssiValue > best.rssiValue) best = network;
        }
        if (!best) return result(nil, @"選択したWi-Fiが見つかりませんでした。");
        if (![interface associateToNetwork:best password:password error:&error]) {
            return result(nil, error.localizedDescription ?: @"Wi-Fiに接続できませんでした。");
        }
        return result(@YES, nil);
    }

    NSMutableDictionary<NSString *, CWNetwork *> *best_by_name = [NSMutableDictionary dictionary];
    for (CWNetwork *network in networks) {
        NSString *name = network.ssid;
        if (!name.length) continue;
        CWNetwork *prior = best_by_name[name];
        if (!prior || network.rssiValue > prior.rssiValue) best_by_name[name] = network;
    }
    NSString *connected = interface.ssid;
    NSArray<CWNetwork *> *sorted = [best_by_name.allValues sortedArrayUsingComparator:
        ^NSComparisonResult(CWNetwork *a, CWNetwork *b) {
            if ([a.ssid isEqualToString:connected]) return NSOrderedAscending;
            if ([b.ssid isEqualToString:connected]) return NSOrderedDescending;
            if (a.rssiValue != b.rssiValue) return a.rssiValue > b.rssiValue ? NSOrderedAscending : NSOrderedDescending;
            return [a.ssid localizedCompare:b.ssid];
        }];
    NSMutableArray *rows = [NSMutableArray array];
    for (CWNetwork *network in sorted) {
        if (rows.count == 12) break;
        BOOL secure = personal(network);
        [rows addObject:@{@"id": network.ssid, @"name": network.ssid,
            @"signal": @(MAX(0, MIN(100, 2 * (network.rssiValue + 100)))),
            @"connected": @([network.ssid isEqualToString:connected]),
            @"can_connect": @(secure || open_network(network)), @"password_required": @(secure)
        }];
    }
    return result(rows, nil);
}

char *sd_wifi_password(const char *name) {
    @autoreleasepool {
        NSAlert *alert = [NSAlert new];
        alert.messageText = @"Wi-Fiに接続";
        alert.informativeText = [NSString stringWithFormat:@"「%@」のパスワードを入力してください。", @(name)];
        [alert addButtonWithTitle:@"接続"];
        [alert addButtonWithTitle:@"キャンセル"];
        NSSecureTextField *field = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(0, 0, 280, 26)];
        field.placeholderString = @"Wi-Fiパスワード";
        alert.accessoryView = field;
        [alert.window setInitialFirstResponder:field];
        return [alert runModal] == NSAlertFirstButtonReturn && field.stringValue.length
            ? strdup(field.stringValue.UTF8String) : NULL;
    }
}

@interface SDBatteryReader : NSObject <CBCentralManagerDelegate, CBPeripheralDelegate>
@property(nonatomic, strong) CBCentralManager *manager;
@property(nonatomic, strong) NSMutableDictionary<NSUUID *, CBPeripheral *> *pending;
@property(nonatomic, strong) NSMutableDictionary<NSUUID *, NSDictionary *> *rows;
@property(nonatomic, strong) dispatch_semaphore_t done;
@property(nonatomic, copy) NSString *error;
@property(nonatomic) BOOL started;
@end

@implementation SDBatteryReader
- (void)centralManagerDidUpdateState:(CBCentralManager *)central {
    if (self.started || central.state == CBManagerStateUnknown || central.state == CBManagerStateResetting) return;
    self.started = YES;
    if (central.state != CBManagerStatePoweredOn) {
        self.error = central.state == CBManagerStateUnauthorized ? @"Bluetoothへのアクセスを許可してください。" : @"Bluetoothを利用できません。";
        dispatch_semaphore_signal(self.done);
        return;
    }
    CBUUID *battery = [CBUUID UUIDWithString:@"180F"];
    for (CBPeripheral *device in [central retrieveConnectedPeripheralsWithServices:@[battery]]) {
        self.pending[device.identifier] = device;
        self.rows[device.identifier] = @{@"name": device.name ?: @"Bluetooth機器", @"battery": NSNull.null};
        device.delegate = self;
        [central connectPeripheral:device options:nil];
    }
    if (!self.pending.count) dispatch_semaphore_signal(self.done);
}
- (void)finish:(CBPeripheral *)device battery:(NSNumber *)battery {
    if (!self.pending[device.identifier]) return;
    if (battery) self.rows[device.identifier] = @{@"name": device.name ?: @"Bluetooth機器", @"battery": battery};
    [self.pending removeObjectForKey:device.identifier];
    [self.manager cancelPeripheralConnection:device];
    if (!self.pending.count) dispatch_semaphore_signal(self.done);
}
- (void)centralManager:(CBCentralManager *)central didConnectPeripheral:(CBPeripheral *)device {
    [device discoverServices:@[[CBUUID UUIDWithString:@"180F"]]];
}
- (void)centralManager:(CBCentralManager *)central didFailToConnectPeripheral:(CBPeripheral *)device error:(NSError *)error {
    [self finish:device battery:nil];
}
- (void)centralManager:(CBCentralManager *)central didDisconnectPeripheral:(CBPeripheral *)device error:(NSError *)error {
    [self finish:device battery:nil];
}
- (void)peripheral:(CBPeripheral *)device didDiscoverServices:(NSError *)error {
    CBService *service = device.services.firstObject;
    if (error || !service) { [self finish:device battery:nil]; return; }
    [device discoverCharacteristics:@[[CBUUID UUIDWithString:@"2A19"]] forService:service];
}
- (void)peripheral:(CBPeripheral *)device didDiscoverCharacteristicsForService:(CBService *)service error:(NSError *)error {
    CBCharacteristic *level = service.characteristics.firstObject;
    if (error || !level) { [self finish:device battery:nil]; return; }
    [device readValueForCharacteristic:level];
}
- (void)peripheral:(CBPeripheral *)device didUpdateValueForCharacteristic:(CBCharacteristic *)level error:(NSError *)error {
    const uint8_t *bytes = level.value.bytes;
    NSNumber *battery = !error && level.value.length == 1 && bytes[0] <= 100 ? @(bytes[0]) : nil;
    [self finish:device battery:battery];
}
@end

static char *bluetooth(void) {
    dispatch_queue_t queue = dispatch_queue_create("com.dualdock.bluetooth-battery", DISPATCH_QUEUE_SERIAL);
    SDBatteryReader *reader = [SDBatteryReader new];
    reader.done = dispatch_semaphore_create(0);
    reader.pending = [NSMutableDictionary dictionary];
    reader.rows = [NSMutableDictionary dictionary];
    dispatch_sync(queue, ^{
        reader.manager = [[CBCentralManager alloc] initWithDelegate:reader queue:queue
            options:@{CBCentralManagerOptionShowPowerAlertKey: @NO}];
    });
    long timed_out = dispatch_semaphore_wait(reader.done, dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_SEC));
    __block char *response;
    dispatch_sync(queue, ^{
        for (CBPeripheral *device in reader.pending.allValues) {
            device.delegate = nil;
            [reader.manager cancelPeripheralConnection:device];
        }
        reader.manager.delegate = nil;
        NSString *error = reader.error;
        if (timed_out && !reader.started) error = @"Bluetoothの許可または接続状態を確認してください。";
        response = result(reader.rows.allValues, error);
    });
    return response;
}

static BOOL read_audio(AudioObjectID device, AudioObjectPropertyAddress property, void *value, UInt32 size) {
    return AudioObjectGetPropertyData(device, &property, 0, NULL, &size, value) == noErr;
}

static BOOL write_audio(AudioObjectID device, AudioObjectPropertyAddress property, const void *value, UInt32 size) {
    return AudioObjectSetPropertyData(device, &property, 0, NULL, size, value) == noErr;
}

static char *audio(NSString *operation, int number) {
    AudioObjectPropertyAddress default_output = {kAudioHardwarePropertyDefaultOutputDevice,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
    AudioObjectID device = kAudioObjectUnknown;
    AudioObjectPropertyAddress volume = {kAudioHardwareServiceDeviceProperty_VirtualMainVolume,
        kAudioDevicePropertyScopeOutput, kAudioObjectPropertyElementMain};
    AudioObjectPropertyAddress mute = {kAudioDevicePropertyMute,
        kAudioDevicePropertyScopeOutput, kAudioObjectPropertyElementMain};
    Float32 scalar = 0;
    UInt32 muted = 0;
    BOOL have_device = read_audio(kAudioObjectSystemObject, default_output, &device, sizeof device)
        && device != kAudioObjectUnknown;
    BOOL have_level = have_device && read_audio(device, volume, &scalar, sizeof scalar) && isfinite(scalar);
    BOOL have_mute = have_device && read_audio(device, mute, &muted, sizeof muted);
    if ([operation isEqualToString:@"audio_snapshot"]) {
        return result(@{@"volume": have_level ? @(lroundf(scalar * 100)) : NSNull.null,
            @"muted": @(muted != 0), @"microphone_volume": NSNull.null, @"microphone_muted": NSNull.null}, nil);
    }
    if ([operation isEqualToString:@"audio_mute"]) {
        muted = !muted;
        return have_mute && write_audio(device, mute, &muted, sizeof muted)
            ? result(@YES, nil) : result(nil, @"この出力機器はミュート操作に対応していません。");
    }
    if (!have_level) return result(nil, @"この出力機器は音量調整に対応していません。");
    int level = [operation isEqualToString:@"audio_set"] ? number : (int)lroundf(scalar * 100) + number;
    level = MAX(0, MIN(100, level));
    scalar = (Float32)level / 100.0f;
    return write_audio(device, volume, &scalar, sizeof scalar) ? result(@(level), nil)
        : result(nil, @"この出力機器の音量を変更できませんでした。");
}

static char *inputSources(NSString *selection) {
    NSDictionary *filter = @{(__bridge NSString *)kTISPropertyInputSourceCategory: (__bridge NSString *)kTISCategoryKeyboardInputSource,
        (__bridge NSString *)kTISPropertyInputSourceIsEnabled: @YES,
        (__bridge NSString *)kTISPropertyInputSourceIsSelectCapable: @YES};
    NSArray *sources = CFBridgingRelease(TISCreateInputSourceList((__bridge CFDictionaryRef)filter, false));
    if (!sources) return result(nil, @"入力ソース一覧を取得できませんでした。");

    TISInputSourceRef current = TISCopyCurrentKeyboardInputSource();
    NSString *currentId = current ? (__bridge NSString *)TISGetInputSourceProperty(current, kTISPropertyInputSourceID) : nil;
    if (current) CFRelease(current);
    NSMutableArray *rows = [NSMutableArray array];
    for (id entry in sources) {
        TISInputSourceRef source = (__bridge TISInputSourceRef)entry;
        NSString *sourceId = (__bridge NSString *)TISGetInputSourceProperty(source, kTISPropertyInputSourceID);
        NSString *name = (__bridge NSString *)TISGetInputSourceProperty(source, kTISPropertyLocalizedName);
        if (!sourceId.length || !name.length) continue;
        if ([selection isEqualToString:sourceId]) {
            return TISSelectInputSource(source) == noErr
                ? result(@YES, nil) : result(nil, @"入力ソースを切り替えられませんでした。");
        }
        [rows addObject:@{@"id": sourceId, @"name": name, @"selected": @([sourceId isEqualToString:currentId])}];
    }
    if (selection) return result(nil, @"選択できる入力ソースが見つかりません。");
    return result(rows, nil);
}

static void appendDockApp(NSMutableArray *apps, NSMutableSet *seen, NSURL *url, NSString *name) {
    if (!url.fileURL) return;
    url = url.URLByResolvingSymlinksInPath;
    NSString *path = url.path;
    BOOL directory = NO;
    if (![path.pathExtension.lowercaseString isEqualToString:@"app"] ||
        ![NSFileManager.defaultManager fileExistsAtPath:path isDirectory:&directory] ||
        !directory || [seen containsObject:path]) return;
    [seen addObject:path];
    if (!name.length) name = [NSFileManager.defaultManager displayNameAtPath:path];
    [apps addObject:@{@"name": name, @"path": path}];
}

static char *dockApps(void) {
    CFPreferencesAppSynchronize(CFSTR("com.apple.dock"));
    NSArray *tiles = [NSUserDefaults.standardUserDefaults persistentDomainForName:@"com.apple.dock"][@"persistent-apps"];
    NSMutableArray *apps = [NSMutableArray array];
    NSMutableSet *seen = [NSMutableSet set];
    appendDockApp(apps, seen, [NSURL fileURLWithPath:@"/System/Library/CoreServices/Finder.app"], nil);
    for (NSDictionary *tile in tiles) {
        if (![tile isKindOfClass:NSDictionary.class] || ![tile[@"tile-type"] isEqual:@"file-tile"]) continue;
        NSDictionary *data = tile[@"tile-data"];
        if (![data isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *file = data[@"file-data"];
        if (![file isKindOfClass:NSDictionary.class]) continue;
        NSString *address = file[@"_CFURLString"];
        if (![address isKindOfClass:NSString.class]) continue;
        NSURL *url = [address hasPrefix:@"/"] ? [NSURL fileURLWithPath:address] : [NSURL URLWithString:address];
        NSString *name = data[@"file-label"];
        appendDockApp(apps, seen, url, [name isKindOfClass:NSString.class] ? name : nil);
    }
    return result(apps, nil);
}

char *sd_quick_control(const char *operation, const char *name, const char *secret, int number) {
    @autoreleasepool {
        NSString *action = @(operation);
        if ([action hasPrefix:@"wifi_"]) return wifi(action, name ? @(name) : nil, secret ? @(secret) : nil, number);
        if ([action hasPrefix:@"audio_"]) return audio(action, number);
        if ([action isEqualToString:@"bluetooth"]) return bluetooth();
        if ([action isEqualToString:@"dock_apps"]) return dockApps();
        if ([action isEqualToString:@"input_sources"]) return inputSources(name ? @(name) : nil);
        return result(nil, @"未対応のクイック設定です。");
    }
}
