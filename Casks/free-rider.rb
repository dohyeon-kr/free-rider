cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.41.0"
  sha256 arm:   "f90074a3d17b397e7c8048e649efade43753a5bad48ce2b924d5814c9bcdaf7e",
         intel: "de6f190ce8b7b9b43d25d15c80c00dc0056487037898da7aa6f1afdf659c9aeb"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
